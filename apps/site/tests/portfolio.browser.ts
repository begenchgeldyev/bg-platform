import assert from 'node:assert/strict';
import type { Activity, PortfolioQuery } from '@bg/core';
import { AdminVisitsController } from '../admin/admin-visits.controller';
import { Capture } from '../portfolio/capture';
import { servePublicAsset } from '../site';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const reads: PortfolioQuery[] = [];
const events: Activity[] = [];
const profile = 'a'.repeat(32);
const marker = `<img src=x onerror=alert(1)> ${'x'.repeat(100)}`;
let allowed = true;
const controller = new AdminVisitsController({
  projectAccess: async () => (allowed ? 'editor' : 'visitor'),
  canReadMetrics: async () => allowed,
  visitsEnabled: true,
  visitsRepository: {
    async getOverview() {
      throw Error('fixture');
    },
    async listHistory() {
      throw Error('unexpected history read');
    },
    async listJournal() {
      throw Error('unexpected journal read');
    },
  },
  metricsRepository: { list: async () => [] },
  portfolio: {
    async read(q) {
      reads.push(q);
      const report = q.report;
      if (report === 'summary')
        return {
          report,
          views: 4,
          pdf: 1,
          visitors: null,
          observed: { visitors: 2, pages: [], periods: 2, measured: 0, online: 0 },
          coverage: { since: Date.now(), partial: true, enabled: true },
          daily: [],
          ranking: [],
        };
      if (report === 'profiles') return { report, rows: [{ profile, views: 4, questions: 1, first: Date.now(), last: Date.now() }] };
      assert.equal(q.profile, profile);
      return {
        report,
        rows: [
          { kind: 'time', at: Date.parse('2026-12-13T17:00:00Z'), ms: 10000, path: '/projects/3' },
          { kind: 'turn', at: Date.now(), conversation: 'first', outcome: 'ok', path: '/', question: marker, answer: 'fixture reply' },
        ],
      };
    },
  },
});
const capture = new Capture(
  {
    append: async (e) => {
      events.push(e);
      return true;
    },
    enrich: async () => {},
    gap: async () => {},
  },
  'test'.repeat(10),
  undefined,
  false,
  async (id) => (id === 3 ? { githubUrl: null, liveUrl: null, isHidden: false } : null),
);
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(req) {
    const path = new URL(req.url).pathname;
    if (path.startsWith('/public/')) return servePublicAsset(path, req);
    if (path === '/admin/visits' && req.method === 'GET') return controller.page(req);
    if (path === '/admin/visits/report' && req.method === 'POST') return controller.report(req);
    if (path === '/api/activity' && req.method === 'POST') return capture.ingest(req, null);
    if (path === '/projects') {
      const res = new Response('<body><script src="/public/activity.js"></script></body>', { headers: { 'content-type': 'text/html' } });
      capture.page(req, res, '/projects', null);
      return res;
    }
    return new Response(null, { status: 404 });
  },
});
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', headless: true });
try {
  const origin = server.url.origin;
  const denied = async (source: string) =>
    assert.equal(
      (
        await fetch(`${origin}/admin/visits/report`, {
          method: 'POST',
          headers: { origin: source, 'content-type': 'application/json' },
          body: '{}',
        })
      ).status,
      403,
    );
  await denied('https://elsewhere.test');
  allowed = false;
  await denied(origin);
  allowed = true;
  assert.equal(reads.length, 0);
  const page = await browser.newPage({ baseURL: origin, viewport: { width: 320, height: 900 }, userAgent: 'Mozilla/5.0 Chrome/138.0' });
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on('pageerror', (e: Error) => errors.push(e.message));
  await page.route('**/*', (route: { request: () => { url: () => string }; continue: () => unknown; abort: () => unknown }) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  );
  await page.addInitScript(() => {
    document.hasFocus = () => false;
  });
  await page.goto('/projects?utm_source=portfolio&extra=secret');
  await page.evaluate(() => {
    const a = document.createElement('a');
    a.textContent = 'Card';
    a.className = 'project-card-link';
    a.href = '/projects/3?hide=this';
    a.onclick = (e) => e.preventDefault();
    document.body.append(a);
  });
  await Promise.all([
    page.waitForResponse(
      (res: { url: () => string; status: () => number }) =>
        res.url().endsWith('/api/activity') && res.status() === 204 && events.some((e) => e.kind === 'action'),
    ),
    page.getByText('Card').press('Enter'),
  ]);
  const sample = page.waitForRequest(
    (req: { url: () => string; postDataJSON: () => { kind: string } }) =>
      req.url().endsWith('/api/activity') && req.postDataJSON().kind === 'time',
  );
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  assert.equal((await sample).postDataJSON().focus, null);
  await page.goto('/admin/visits');
  const board = page.locator('#portfolio-reports');
  await board.getByText(/2 distinct profiles/).waitFor();
  assert.deepEqual(
    reads.map((q) => q.report),
    ['summary'],
  );
  await board.getByRole('button', { name: 'Visitor profiles' }).press('Enter');
  await board.getByRole('button', { name: 'Visitor aaaaaaaaaa' }).press('Enter');
  await board.getByRole('button', { name: 'Read conversation' }).press('Enter');
  await board.getByText('fixture reply').waitFor();
  assert.ok((await board.innerText()).includes(marker));
  assert.ok((await board.innerText()).includes('23:59:50 · /projects/3'));
  assert.equal(await board.locator('img').count(), 0);
  assert.equal(page.url(), `${origin}/admin/visits`);
  assert.equal(await board.evaluate((el: HTMLElement) => el.scrollWidth > el.clientWidth + 1), false);
  assert.deepEqual(
    reads.map((q) => q.report),
    ['summary', 'profiles', 'timeline'],
  );
  assert.deepEqual(
    events.filter((e) => e.kind === 'action').map((e) => [e.control, e.destination]),
    [['card', '/projects/3']],
  );
  assert.equal(events.filter((e) => e.kind === 'view').length, 1);
  assert.equal(events[0].source, 'portfolio');
  assert.deepEqual(errors, []);
  console.log('PASS confirmed landing, dynamic keyboard action, private reports, literal conversation text and narrow layout');
} finally {
  await browser.close();
  server.stop(true);
}
