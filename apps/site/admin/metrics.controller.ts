import type { MetricsRepository } from '@bg/core';
import type { RateLimiter } from '../http/rate-limit';
import { readJsonWithin, refuseCrossSite, refuseNonJson } from '../http/requests';
import { renderComponentTemplate, renderDynamicPage } from '../site';
import { renderTraffic } from './traffic';

interface MetricsDeps {
  metrics: Pick<MetricsRepository, 'list' | 'record'>;
  canRead: (req: Request) => Promise<boolean>;
  rateLimiter: RateLimiter;
}

export class MetricsController {
  constructor(private readonly deps: MetricsDeps) {}

  async page(req: Request) {
    if (!(await this.deps.canRead(req))) {
      return new Response(null, { status: 303, headers: { Location: '/admin', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
    }
    const days = new URL(req.url).searchParams.get('days') === '30' ? 30 : 7;
    const today = Date.now();
    const dates = Array.from({ length: days }, (_, i) => new Date(today - (days - i - 1) * 86400000).toISOString().slice(0, 10));
    const metrics = await this.deps.metrics.list(dates[0], dates[days - 1]);
    const contentHtml = await renderComponentTemplate('admin/metrics.html', renderTraffic(dates, metrics));
    return renderDynamicPage(req, { page: 'admin', title: 'Metrics — Admin', contentHtml });
  }

  async view(req: Request, ip: string) {
    const refused = refuseCrossSite(req) || refuseNonJson(req);
    if (refused) return refused;
    if (!this.deps.rateLimiter.take(ip).ok) return new Response(null, { status: 429 });
    const body = await readJsonWithin(req, 80);
    if (!body.ok) return body.response;
    if (typeof body.value !== 'string' || body.value === '/resume.pdf') return new Response(null, { status: 400 });
    await this.deps.metrics.record(body.value);
    return new Response(null, { status: 204 });
  }

  recordPdf(req: Request, response: Response) {
    const filename = decodeURIComponent(new URL(req.url).pathname);
    if (filename !== '/public/Begench-Geldyev-Resume.pdf' && filename !== '/public/Begench Geldyev(CV).pdf') return;
    if (req.method !== 'GET' || req.headers.get('sec-purpose')?.includes('prefetch')) return;
    if (
      response.status !== 200 &&
      response.status !== 304 &&
      !(response.status === 206 && response.headers.get('content-range')?.startsWith('bytes 0-'))
    )
      return;
    void this.deps.metrics.record('/resume.pdf').catch(() => console.warn('Could not record Resume PDF request'));
  }
}
