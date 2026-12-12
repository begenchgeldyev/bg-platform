import assert from 'node:assert/strict';
import type { DailyMetric, ProjectAccess, VisitsJournalFilter, VisitsJournalPage, VisitsOverview } from '@bg/core';
import { AdminController } from '../admin/admin.controller';
import { AdminVisitsController } from '../admin/admin-visits.controller';
import { servePublicAsset } from '../site';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const visits: VisitsJournalPage['rows'] = Array.from({ length: 28 }, (_, i) => ({
  id: 100 - i,
  visitedAt: new Date(Date.now() - i * 1000),
  ip: i === 27 ? '192.0.2.24' : '2001:db8::5',
  path: i === 27 ? '/resume' : `/projects/${'x'.repeat(160)}`,
  referrer: 'https://example.test/a<svg>',
  userAgent: `Synthetic </script><img src=x>${'z'.repeat(300)}`,
  browser: 'Unknown',
  device: 'Desktop',
  language: 'ru',
  country: 'Example',
  city: null,
}));
const counts = { views: 28, visitors: 2 };
const overview: VisitsOverview = {
  today: counts,
  last7Days: counts,
  last30Days: counts,
  onlineNow: 2,
  daily: [{ date: visits[0].visitedAt.toISOString().slice(0, 10), ...counts }],
  paths: [
    { label: visits[0].path, views: 27 },
    { label: '/resume', views: 1 },
  ],
  sources: [{ label: 'Direct', views: 28 }],
  languages: [{ label: 'ru', views: 28 }],
  devices: [{ label: 'Desktop', views: 28 }],
};
let access: ProjectAccess = 'editor';
let metricsAllowed = true;
let fail = false;
let initialEmpty = false;
let overviewReads = 0;
let metricsReads = 0;
function metricsEndingOn(to: string): DailyMetric[] {
  const date = (offset: number) => new Date(Date.parse(to) - offset * 86400000).toISOString().slice(0, 10);
  return [
    { day: to, path: '/', hits: 17, projectName: null },
    { day: date(6), path: '/projects', hits: 9, projectName: null },
    { day: date(12), path: '/resume', hits: 30, projectName: null },
    { day: date(1), path: '/resume.pdf', hits: 2, projectName: null },
    { day: date(12), path: '/resume.pdf', hits: 12, projectName: null },
  ];
}
const filters: VisitsJournalFilter[] = [];
const projectAccess = async () => access;
const controller = new AdminVisitsController({
  projectAccess,
  visitsEnabled: true,
  canReadMetrics: async () => metricsAllowed,
  metricsRepository: {
    async list(from, to) {
      metricsReads++;
      return metricsEndingOn(to).filter((row) => row.day >= from);
    },
  },
  visitsRepository: {
    async getOverview() {
      overviewReads++;
      if (!initialEmpty) return overview;
      const zero = { views: 0, visitors: 0 };
      return {
        today: zero,
        last7Days: zero,
        last30Days: zero,
        onlineNow: 0,
        daily: [],
        paths: [],
        sources: [],
        languages: [],
        devices: [],
      };
    },
    async listJournal(filter) {
      filters.push(filter);
      if (fail) throw new Error('fixture unavailable');
      const rows = initialEmpty ? [] : visits.filter((r) => (!filter.ip || filter.ip === r.ip) && (!filter.path || filter.path === r.path));
      const page = Math.min(filter.page || 1, Math.max(1, Math.ceil(rows.length / 25)));
      return { rows: rows.slice((page - 1) * 25, page * 25), total: rows.length, page };
    },
  },
});
const projects = new AdminController({ projectsRepository: { list: async () => [] }, projectAccess });
const site = new URL('../', import.meta.url).pathname;
let css: string | null = null;
if (!(await Bun.file(`${site}public/assets/tailwind.css`).exists())) {
  const build = Bun.spawn(
    [process.execPath, 'run', '--bun', 'tailwindcss', '-c', 'tailwind.config.js', '-i', './styles/tailwind.css', '--minify'],
    { cwd: site, stdout: 'pipe', stderr: 'inherit' },
  );
  css = await new Response(build.stdout).text();
  assert.equal(await build.exited, 0);
}
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(req) {
    const path = new URL(req.url).pathname;
    if (path === '/admin/visits' && req.method === 'POST') return controller.journal(req);
    if (req.method !== 'GET' && req.method !== 'HEAD') return new Response(null, { status: 405 });
    if (path === '/admin') return projects.page(req);
    if (path === '/admin/visits') return controller.page(req);
    if (css && path === '/public/assets/tailwind.css') return new Response(css, { headers: { 'Content-Type': 'text/css' } });
    if (path.startsWith('/public/')) return (await servePublicAsset(path)) || new Response(null, { status: 404 });
    return new Response(null, { status: 404 });
  },
});
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', headless: true });
try {
  const page = await browser.newPage({ baseURL: server.url.toString(), viewport: { width: 1440, height: 950 } });
  page.setDefaultTimeout(4500);
  const urls: string[] = [];
  const errors: string[] = [];
  type Route = Parameters<Parameters<typeof page.route>[1]>[0];
  await page.route('**/*', (route: Route) => {
    const req = route.request(),
      url = new URL(req.url());
    urls.push(url.href);
    if (url.origin !== server.url.origin || (req.method() === 'POST' && url.pathname !== '/admin/visits')) {
      errors.push('Unexpected request');
      return route.abort();
    }
    return route.continue();
  });
  page.on('pageerror', (error: Error) => errors.push(error.message));
  const nav = page.getByRole('navigation', { name: 'Admin sections' });
  const period = page.getByRole('navigation', { name: 'Reporting period' });
  const traffic = page.getByRole('region', { name: 'Traffic', exact: true });
  const summary = page.getByRole('region', { name: 'Summary', exact: true });
  const summaryCards = () => summary.locator('dl').evaluateAll((cards) => cards.map((card) => card.textContent));
  const expectedCards = ['Page views17Est. visitors2', 'Page views26Est. visitors2', 'Page views56Est. visitors2'];
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const journal = page.locator('#visit-results');
  const waitRange = (text: string) => journal.getByText(text, { exact: true }).waitFor();
  await page.goto('/admin');
  assert.equal(await nav.getByRole('link', { name: 'Projects' }).getAttribute('aria-current'), 'page');
  assert.equal(await page.getByRole('link', { name: 'Metrics', exact: true }).count(), 0);
  await nav.getByRole('link', { name: 'Visits' }).press('Enter');
  await waitRange('Visits 1–25 of 28');
  const snapshot = await page.locator('#visit-overview').innerHTML();
  const trafficSnapshot = await traffic.locator('dl').innerHTML();
  assert.equal(await nav.getByRole('link', { name: 'Visits' }).getAttribute('aria-current'), 'page');
  assert.equal(await period.getByRole('link', { name: '7 days' }).getAttribute('aria-current'), 'true');
  assert.deepEqual(await traffic.locator('dd').allTextContents(), ['26', '2']);
  assert.deepEqual(await summaryCards(), expectedCards);
  assert.equal(await page.locator('main main').count(), 0);
  await traffic.getByText('Daily totals', { exact: true }).press('Space');
  await traffic.getByRole('columnheader', { name: 'Resume PDF' }).waitFor();
  assert.equal(await traffic.locator('tbody tr').count(), 7);
  const todayRow = traffic.getByRole('row').filter({ has: page.getByRole('rowheader', { name: /^Today \(/ }) });
  assert.deepEqual(await todayRow.getByRole('cell').allTextContents(), ['17', '0']);
  await traffic.getByText('Daily totals', { exact: true }).press('Enter');
  const trend = page.getByRole('img', { name: /^Daily estimated visitors from detailed visits/ });
  assert.equal(await trend.locator('polyline').count(), 1);
  assert.equal(await trend.locator('circle').count(), overview.daily.length);
  assert.equal(await trend.locator('rect').count(), 0);
  const visitorEstimates = page.getByText('Daily visitor estimates', { exact: true });
  await visitorEstimates.press('Space');
  await page.getByRole('columnheader', { name: 'Est. visitors' }).waitFor();
  await visitorEstimates.press('Enter');
  await button('Details').first().press('Enter');
  assert.equal(await button('Hide details').evaluate((e: Element) => e === document.activeElement), true);
  assert.equal(await page.locator('.visit-detail:visible dd').last().textContent(), visits[0].userAgent);
  await button('Details').first().click();
  assert.equal(await page.locator('.visit-detail:visible').count(), 1);
  await button('Hide details').press('Space');
  assert.equal(await page.locator('.visit-detail:visible').count(), 0);
  await button('Next').press('Space');
  await waitRange('Visits 26–28 of 28');
  assert.equal(await page.locator('#visit-results-heading').evaluate((e: Element) => e === document.activeElement), true);
  assert.equal(await button('Next').isDisabled(), true);
  await button('Previous').press('Enter');
  await waitRange('Visits 1–25 of 28');
  const ip = page.getByLabel('IP address', { exact: true });
  await ip.fill('192.0.2.24');
  await page.getByLabel('Visited path', { exact: true }).fill('/resume');
  await ip.press('Enter');
  await waitRange('Visits 1–1 of 1');
  assert.equal(await button('Details').count(), 1);
  assert.deepEqual(filters.at(-1), { ip: '192.0.2.24', path: '/resume' });
  await ip.fill('192.0.2.33');
  await button('Apply filters').click();
  await waitRange('No visits match these filters.');
  await ip.fill('invalid');
  await button('Apply filters').press('Enter');
  await page.getByText('Enter a valid IP address.').waitFor();
  assert.equal(await ip.evaluate((e: Element) => e === document.activeElement), true);
  assert.equal(await ip.inputValue(), 'invalid');
  fail = true;
  await button('Clear filters').click();
  await page.getByText('Couldn’t load visits.', { exact: true }).waitFor();
  assert.equal(await ip.inputValue(), 'invalid');
  fail = false;
  await button('Try again').press('Enter');
  await waitRange('Visits 1–25 of 28');
  assert.equal(await ip.inputValue(), '');
  assert.equal(await page.locator('#visit-overview').innerHTML(), snapshot);
  assert.equal(await traffic.locator('dl').innerHTML(), trafficSnapshot);
  assert.equal(overviewReads, 1);
  assert.equal(metricsReads, 1);
  console.log('PASS desktop navigation, daily totals, details, keyboard paging/focus, filters, retry, unchanged summaries');

  await page.setViewportSize({ width: 320, height: 780 });
  await button('Details').first().click();
  assert.equal(await page.locator('.visit-detail:visible').count(), 1);
  assert.deepEqual(
    await page.locator('[data-visits-board]').evaluate((e: HTMLElement) =>
      Array.from(e.querySelectorAll('*'))
        .filter((n) => n.getBoundingClientRect().right > e.clientWidth + 1)
        .slice(0, 8)
        .map((n) => `${n.tagName}.${n.className}`),
    ),
    [],
  );
  assert.equal(
    await page
      .locator('.visit-detail:visible dd')
      .last()
      .evaluate((e: HTMLElement) => e.scrollWidth <= e.clientWidth && e.offsetHeight > 36),
    true,
  );
  assert.equal(
    await page
      .locator('.visit-table td')
      .first()
      .evaluate((e: Element) => getComputedStyle(e).display),
    'block',
  );
  assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
  assert.equal(
    urls.some((url) => url.includes('192.0.2.') || url.includes('2001:db8')),
    false,
  );
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await period.getByRole('link', { name: '30 days' }).press('Enter');
  await page.waitForURL('**/admin/visits?days=30');
  assert.equal(await period.getByRole('link', { name: '30 days' }).getAttribute('aria-current'), 'true');
  assert.deepEqual(await traffic.locator('dd').allTextContents(), ['56', '14']);
  assert.deepEqual(await summaryCards(), expectedCards);
  await traffic.getByText('Daily totals', { exact: true }).press('Space');
  assert.equal(await traffic.locator('tbody tr').count(), 30);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await period.getByRole('link', { name: '7 days' }).press('Enter');
  await page.waitForURL('**/admin/visits');
  assert.deepEqual(await traffic.locator('dd').allTextContents(), ['26', '2']);
  assert.deepEqual(await summaryCards(), expectedCards);
  await nav.getByRole('link', { name: 'Projects' }).click();
  await page.locator('[data-admin-app]').waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  initialEmpty = true;
  await nav.getByRole('link', { name: 'Visits' }).click();
  await page.getByText('No detailed visits in this period.', { exact: true }).waitFor();
  assert.equal(await page.locator('.visit-metrics strong').innerText(), '0');
  assert.deepEqual(await traffic.locator('dd').allTextContents(), ['26', '2']);
  initialEmpty = false;
  console.log('PASS 320px wrapping, 7/30-day navigation, older PDF totals, no IP in request URLs/storage, empty detailed collection');

  metricsAllowed = false;
  const allowedReads = metricsReads;
  await page.goto('/admin/visits');
  await waitRange('Visits 1–25 of 28');
  assert.equal(await traffic.count(), 0);
  assert.deepEqual(await summaryCards(), Array(3).fill('Est. visitors2'));
  assert.equal(metricsReads, allowedReads);
  metricsAllowed = true;
  console.log('PASS denied metrics are not read or shown; journal remains accessible');

  for (const denied of ['visitor', 'read-only'] as const) {
    access = 'editor';
    await page.goto('/admin/visits');
    await waitRange('Visits 1–25 of 28');
    access = denied;
    await button('Next').press('Enter');
    await page.locator(denied === 'visitor' ? '[data-admin-login]' : '#admin-unauthorized-logout').waitFor();
    assert.equal(await page.locator('[data-visits-board]').count(), 0);
    assert.equal((await page.content()).includes('2001:db8::5'), false);
  }
  assert.deepEqual(errors, []);
  console.log('PASS expired and denied sessions purge all visit data; no unexpected requests or page errors');
} finally {
  await browser.close();
  server.stop(true);
}
