import type { MetricsRepository, ProjectAccessResolver, VisitsJournalFilter, VisitsRepository } from '@bg/core';
import { readJsonWithin, refuseCrossSite } from '../http/requests';
import { renderComponentTemplate } from '../site';
import { normalizeIp } from '../visits/routable-ip';
import { renderAdminAccess, renderAdminHeader, renderAdminPage } from './admin-page';
import { renderTraffic } from './traffic';
import { renderJournal, renderOverview } from './visits-view';

const headers = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };

function invalid(message: string, field?: string) {
  return Response.json({ message, field }, { status: 400, headers });
}

function validated(value: unknown): VisitsJournalFilter | Response {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid('Invalid filters.');
  const filter: VisitsJournalFilter = {};
  for (const [key, val] of Object.entries(value)) {
    if (key === 'page') {
      if (!Number.isSafeInteger(val) || val < 1 || val > 2147483647) return invalid('Invalid page.');
      filter.page = val;
    } else if (key === 'from' || key === 'to') {
      if (
        typeof val !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(val) ||
        val.startsWith('0000') ||
        new Date(`${val}T00:00:00Z`).toJSON()?.slice(0, 10) !== val
      ) {
        return invalid('Enter a valid date.', key);
      }
      filter[key] = val;
    } else if (key === 'ip') {
      const ip = typeof val === 'string' ? normalizeIp(val) : null;
      if (ip === null) return invalid('Enter a valid IP address.', key);
      filter.ip = ip;
    } else if (key === 'path') {
      if (
        typeof val !== 'string' ||
        val.length > 2048 ||
        !val.startsWith('/') ||
        val.startsWith('//') ||
        /[?#\\\s]/.test(val) ||
        [...val].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)
      ) {
        return invalid('Enter a path beginning with /, without a query or fragment.', key);
      }
      filter.path = val;
    } else return invalid('Invalid filters.');
  }
  if (filter.from && filter.to && filter.from > filter.to) return invalid('End date must be on or after start date.', 'to');
  return filter;
}

export class AdminVisitsController {
  constructor(
    private readonly deps: {
      visitsRepository: Pick<VisitsRepository, 'getOverview' | 'listJournal'>;
      metricsRepository: Pick<MetricsRepository, 'list'>;
      canReadMetrics: (req: Request) => Promise<boolean>;
      visitsEnabled: boolean;
      trustCaddy?: boolean;
      projectAccess: ProjectAccessResolver;
    },
  ) {}

  async page(req: Request) {
    const access = await this.deps.projectAccess(req);
    if (req.method === 'HEAD') return new Response(null, { headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } });
    if (access !== 'editor') return renderAdminAccess(req, access);
    const now = new Date();
    const days = new URL(req.url).searchParams.get('days') === '30' ? 30 : 7;
    const retryUrl = days === 30 ? '/admin/visits?days=30' : '/admin/visits';
    const [traffic, overview, journal] = await Promise.allSettled([
      this.traffic(req, days, now),
      this.deps.visitsRepository.getOverview(now),
      this.deps.visitsRepository.listJournal({}, now),
    ]);
    const content = await renderComponentTemplate('admin/visits.html', {
      header: await renderAdminHeader('Visits'),
      time: now.toISOString().slice(11, 16),
      traffic:
        traffic.status === 'fulfilled'
          ? (traffic.value?.html ?? '')
          : `<p role="alert" class="visit-error">Couldn’t load the traffic summary. <a href="${retryUrl}">Try again</a></p>`,
      capturePaused: this.deps.visitsEnabled ? '' : '<p class="visit-note">Detailed visit capture is paused.</p>',
      overview:
        overview.status === 'fulfilled'
          ? renderOverview(overview.value, now, traffic.status === 'fulfilled' ? traffic.value?.pageViews : undefined)
          : `<p role="alert" class="visit-error">Couldn’t load the detailed visit summary. <a href="${retryUrl}">Try again</a></p>`,
      journal: journal.status === 'fulfilled' ? await renderJournal(journal.value, {}) : '',
      journalError: journal.status === 'rejected' ? 'Couldn’t load visits.' : '',
      retryHidden: journal.status === 'fulfilled' ? 'hidden' : '',
      styles: await renderComponentTemplate('admin/visits-styles.html'),
      script: await renderComponentTemplate('admin/visits-script.html'),
    });
    return renderAdminPage(req, content, 'Visits — Admin');
  }

  private async traffic(req: Request, days: 7 | 30, now: Date) {
    if (!(await this.deps.canReadMetrics(req))) return null;
    const dates = Array.from({ length: 30 }, (_, i) => new Date(now.getTime() - (29 - i) * 86400000).toISOString().slice(0, 10));
    const rows = await this.deps.metricsRepository.list(dates[0], dates[dates.length - 1]);
    const { report, pageViews } = renderTraffic(dates, rows, days);
    return { html: await renderComponentTemplate('admin/metrics.html', report), pageViews };
  }

  async journal(req: Request) {
    const access = await this.deps.projectAccess(req);
    if (access !== 'editor') return new Response(null, { status: access === 'visitor' ? 401 : 403, headers });
    const url = new URL(req.url);
    const origin = req.headers.get('origin');
    const expectedOrigin = this.deps.trustCaddy && req.headers.get('x-forwarded-proto') === 'https' ? `https://${url.host}` : url.origin;
    if (origin !== expectedOrigin || refuseCrossSite(req)) return new Response(null, { status: 403, headers });
    if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
      return new Response(null, { status: 415, headers });
    const body = await readJsonWithin(req, 8192);
    if (!body.ok) return invalid('Invalid filter request.');
    const filter = validated(body.value);
    if (filter instanceof Response) return filter;
    try {
      const journal = await this.deps.visitsRepository.listJournal(filter, new Date());
      return new Response(await renderJournal(journal, filter), { headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } });
    } catch {
      return new Response(null, { status: 503, headers });
    }
  }
}
