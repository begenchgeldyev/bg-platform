import { describe, expect, test } from 'bun:test';
import { createRateLimiter } from '../http/rate-limit';
import { renderComponentTemplate, renderPage } from '../site';
import { MetricsController } from './metrics.controller';

function fixture(allowed = true) {
  const events: string[] = [];
  const controller = new MetricsController({
    canRead: async () => allowed,
    rateLimiter: createRateLimiter({ limit: 1, windowMs: 60000 }),
    metrics: {
      async list(from, to) {
        events.push('list');
        return [
          { day: from, path: '/', hits: 2, projectName: null },
          { day: to, path: '/', hits: 5, projectName: null },
          { day: to, path: '/projects/4', hits: 6, projectName: '<img src=x>' },
          { day: to, path: '/resume.pdf', hits: 3, projectName: null },
        ];
      },
      async record(path) {
        events.push(path);
      },
    },
  });
  return { controller, events };
}

describe('Admin metrics', () => {
  test('denies access before querying metrics', async () => {
    const { controller, events } = fixture(false);
    const response = await controller.page(new Request('http://localhost/admin/metrics'));
    expect(response.status).toBe(303);
    expect(response.headers.get('Location')).toBe('/admin');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(events).toEqual([]);
  });

  test('aggregates public views, separates PDF requests, and escapes project names', async () => {
    const { controller } = fixture();
    const response = await controller.page(new Request('http://localhost/admin/metrics?days=30'));
    const html = await response.text();
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(html).not.toContain('/api/views');
    expect(html.match(/<th scope="row"/g)).toHaveLength(30);
    expect(html).toContain('>13</dd>');
    expect(html).toContain('>3</dd>');
    expect(html).toContain('&lt;img src=x&gt;');
    expect(html.indexOf('>Home<')).toBeLessThan(html.indexOf('&lt;img src=x&gt;'));
    expect(html).not.toContain('<img src=x>');
  });

  test('counts visible activations and back-forward cache restores once each, sending only the path', async () => {
    const script = await renderComponentTemplate('page-view.html');
    expect(await (await renderPage('/', 'en'))?.text()).toContain('/api/views');
    const doc = Object.assign(new EventTarget(), { visibilityState: 'hidden', prerendering: true });
    const recorded: string[] = [];
    const win = new EventTarget();
    const run = new Function('window', 'document', 'location', 'fetch', script.replace(/<\/?script>/g, ''));
    run(win, doc, new URL('http://localhost/resume?source=private#link'), async (_url: string, init: RequestInit) => {
      recorded.push(JSON.parse(String(init.body)));
    });
    doc.visibilityState = 'visible';
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(recorded).toEqual([]);
    doc.prerendering = false;
    doc.dispatchEvent(new Event('prerenderingchange'));
    doc.dispatchEvent(new Event('visibilitychange'));
    win.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: false }));
    expect(recorded).toEqual(['/resume']);
    doc.visibilityState = 'hidden';
    win.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    expect(recorded).toEqual(['/resume']);
    doc.visibilityState = 'visible';
    doc.dispatchEvent(new Event('visibilitychange'));
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(recorded).toEqual(['/resume', '/resume']);
  });

  test('refuses cross-site and non-JSON tracking requests and rate limits writes', async () => {
    const { controller, events } = fixture();
    const post = (headers: Record<string, string>) =>
      controller.view(
        new Request('http://localhost/api/views', {
          method: 'POST',
          headers,
          body: JSON.stringify('/resume'),
        }),
        'visitor',
      );
    const json = { 'content-type': 'application/json' };
    expect((await post({ ...json, 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect((await post({})).status).toBe(415);
    expect((await post(json)).status).toBe(204);
    expect((await post(json)).status).toBe(429);
    expect(events).toEqual(['/resume']);
  });

  test('counts Resume PDF requests, skipping probes and subsequent byte ranges', () => {
    const { controller, events } = fixture();
    const url = 'http://localhost/public/Begench-Geldyev-Resume.pdf';
    controller.recordPdf(new Request(url, { method: 'HEAD' }), new Response());
    controller.recordPdf(new Request(url, { headers: { 'sec-purpose': 'prefetch' } }), new Response());
    controller.recordPdf(new Request(url), new Response(null, { status: 404 }));
    controller.recordPdf(new Request(url), new Response(null, { status: 206, headers: { 'content-range': 'bytes 10-19/20' } }));
    controller.recordPdf(new Request(url), new Response());
    expect(events).toEqual(['/resume.pdf']);
  });
});
