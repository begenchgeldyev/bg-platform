import type { MetricsRepository, ProjectAccessResolver, VisitsJournalFilter, VisitsRepository } from '@bg/core';
import { tomskDay } from '@bg/core';
import { readJsonWithin, refuseCrossSite } from '../http/requests';
import { type ReportStore, reply, report } from '../portfolio/api';
import { sameOrigin } from '../portfolio/capture';
import { renderComponentTemplate } from '../site';
import { normalizeIp } from '../visits/routable-ip';
import { renderAdminAccess, renderAdminHeader, renderAdminPage } from './admin-page';
import { renderTraffic, trafficPeriod } from './traffic';
import { renderDetailedVisits, renderHistory, renderJournal } from './visits-view';

const headers = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };

function invalid(message: string, field?: string) {
  return Response.json({ message, field }, { status: 400, headers });
}

function validated(value: unknown): (VisitsJournalFilter & { visitId?: number }) | Response {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid('Invalid filters.');
  const filter: VisitsJournalFilter & { visitId?: number } = {};
  for (const [key, val] of Object.entries(value)) {
    if (key === 'page' || key === 'visitId') {
      if (!Number.isSafeInteger(val) || val < 1 || val > 2147483647) return invalid(key === 'page' ? 'Invalid page.' : 'Invalid visit.');
      filter[key] = val;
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
      visitsRepository: Pick<VisitsRepository, 'getOverview' | 'listJournal' | 'listHistory'>;
      metricsRepository: Pick<MetricsRepository, 'list'>;
      canReadMetrics: (req: Request) => Promise<boolean>;
      visitsEnabled?: boolean;
      portfolio?: ReportStore;
      trustCaddy?: boolean;
      projectAccess: ProjectAccessResolver;
    },
  ) {}

  async report(req: Request) {
    if (
      !this.deps.portfolio ||
      !sameOrigin(req, this.deps.trustCaddy) ||
      (await this.deps.projectAccess(req)) !== 'editor' ||
      !(await this.deps.canReadMetrics(req))
    )
      return reply(null, 403);
    return report(req, this.deps.portfolio, true);
  }
  async page(req: Request) {
    const access = await this.deps.projectAccess(req);
    if (req.method === 'HEAD') return new Response(null, { headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } });
    if (access !== 'editor') return renderAdminAccess(req, access);
    const now = new Date();
    const period = trafficPeriod(now, new URL(req.url).searchParams.get('offset'));
    const { current, retryUrl } = period;
    const [traffic, overview] = await Promise.allSettled([
      this.traffic(req, period),
      current ? this.deps.visitsRepository.getOverview(now) : undefined,
    ]);
    const audience = overview.status === 'fulfilled' ? overview.value : undefined;
    const metrics = traffic.status === 'fulfilled' ? traffic.value : undefined;

    const showPortfolio = this.deps.portfolio && metrics;
    const content = await renderComponentTemplate('admin/visits.html', {
      portfolio: showPortfolio
        ? await renderComponentTemplate('admin/portfolio.html', {
            today: tomskDay(now.getTime()),
            paused: this.deps.visitsEnabled ? '' : 'Detailed collection is paused.',
          })
        : '',
      archive: showPortfolio ? '<h2 class="visit-heading mt-6">Legacy reports · UTC</h2>' : '',
      header: await renderAdminHeader('Visits'),
      journal: current ? await renderComponentTemplate('admin/visits-section.html') : '',
      traffic:
        traffic.status === 'rejected'
          ? `<p role="alert" class="visit-error">Couldn’t load the traffic summary. <a href="${retryUrl}">Try again</a></p>`
          : metrics
            ? await renderComponentTemplate('admin/metrics.html', metrics.report)
            : '',
      overview: current ? renderDetailedVisits({ data: audience, pageViews: metrics?.pageViews, retryUrl }) : '',
      styles: await renderComponentTemplate('admin/visits-styles.html'),
      script: await renderComponentTemplate('admin/visits-script.html'),
    });
    return renderAdminPage(req, content, 'Visits — Admin');
  }

  private async traffic(req: Request, period: ReturnType<typeof trafficPeriod>) {
    if (!(await this.deps.canReadMetrics(req))) return null;
    const { dates } = period;
    const rows = await this.deps.metricsRepository.list(dates[0], dates[dates.length - 1]);
    return renderTraffic(period, rows);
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
    const request = validated(body.value);
    if (request instanceof Response) return request;
    const { visitId, ...filter } = request;
    try {
      const now = new Date();
      const html =
        visitId === undefined
          ? await renderJournal(await this.deps.visitsRepository.listJournal(filter, now), filter)
          : await renderHistory(await this.deps.visitsRepository.listHistory(visitId, filter, now));
      return new Response(html, { headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } });
    } catch {
      return new Response(null, { status: 503, headers });
    }
  }
}
