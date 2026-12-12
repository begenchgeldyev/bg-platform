import assert from 'node:assert/strict';
import type { DailyMetric, ProjectAccess, VisitsOverview } from '@bg/core';
import { AdminController } from '../admin/admin.controller';
import { AdminVisitsController } from '../admin/admin-visits.controller';
import { servePublicAsset } from '../site';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const counts = { views: 28, visitors: 2 };
const today = new Date().toISOString().slice(0, 10);
const overview: VisitsOverview = {
  today: counts,
  last7Days: counts,
  last30Days: counts,
  onlineNow: 2,
  daily: [{ date: today, ...counts }],
  paths: [],
  sources: [
    { label: 'Direct', views: 21 },
    { label: 'https://fieldnotes.test', views: 7 },
  ],
  countries: [
    { label: 'Canada', views: 18 },
    { label: 'Finland', views: 10 },
  ],
  devices: [
    { label: 'Desktop', views: 18 },
    { label: 'Mobile', views: 10 },
  ],
  browsers: [
    { label: 'Chrome', views: 18 },
    { label: 'Safari', views: 10 },
  ],
  languages: [
    { label: 'en', views: 20 },
    { label: 'ru', views: 8 },
  ],
};
let access: ProjectAccess = 'editor';
let metricsAllowed = true;
let overviewEmpty = false;
let captureEnabled = true;
let overviewReads = 0;
let metricsReads = 0;
let journalReads = 0;
const date = (daysAgo: number) => new Date(Date.parse(today) - daysAgo * 86_400_000).toISOString().slice(0, 10);
const metrics: DailyMetric[] = [
  { day: today, path: '/', hits: 17, projectName: null },
  { day: date(6), path: '/projects', hits: 9, projectName: null },
  { day: date(12), path: '/resume', hits: 30, projectName: null },
  { day: date(1), path: '/resume.pdf', hits: 2, projectName: null },
  { day: date(12), path: '/resume.pdf', hits: 12, projectName: null },
  { day: date(30), path: '/', hits: 40, projectName: null },
  { day: date(59), path: '/projects', hits: 3, projectName: null },
  { day: date(59), path: '/resume.pdf', hits: 5, projectName: null },
];
const projectAccess = async () => access;
const controller = new AdminVisitsController({
  projectAccess,
  get visitsEnabled() {
    return captureEnabled;
  },
  canReadMetrics: async () => metricsAllowed,
  metricsRepository: {
    async list(from, to) {
      metricsReads++;
      return metrics.filter((row) => row.day >= from && row.day <= to);
    },
  },
  visitsRepository: {
    async getOverview() {
      overviewReads++;
      if (!overviewEmpty) return overview;
      const zero = { views: 0, visitors: 0 };
      return {
        today: zero,
        last7Days: zero,
        last30Days: zero,
        onlineNow: 0,
        daily: [],
        paths: [],
        sources: [],
        countries: [],
        devices: [],
        browsers: [],
        languages: [],
      };
    },
    async listJournal() {
      journalReads++;
      throw new Error('Unexpected raw journal read');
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
  const errors: string[] = [];
  type Route = Parameters<Parameters<typeof page.route>[1]>[0];
  await page.route('**/*', (route: Route) => {
    const req = route.request();
    if (new URL(req.url()).origin !== server.url.origin || !['GET', 'HEAD'].includes(req.method())) {
      errors.push(`Unexpected request: ${req.method()} ${req.url()}`);
      return route.abort();
    }
    return route.continue();
  });
  page.on('pageerror', (error: Error) => errors.push(error.message));
  const nav = page.getByRole('navigation', { name: 'Admin sections' });
  const removedActions = page.getByText(/^(View Archive|Log Out)$/i);
  const checkCursor = async () => {
    const cursor = await page.locator('main').evaluate((node: Element) => getComputedStyle(node).cursor);
    assert.ok(cursor === 'auto' || cursor === 'default', `Unexpected Admin cursor: ${cursor}`);
  };
  const traffic = page.getByRole('region', { name: 'Traffic', exact: true });
  const previous = traffic.getByRole('link', { name: 'Previous period' });
  const next = traffic.getByRole('link', { name: 'Next period' });
  const dailyViews = traffic.locator('figure li');
  const rankings = traffic.locator('.visit-pages li');
  const audience = page.getByRole('heading', { name: 'Audience', exact: true });
  const visitOverview = page.locator('#visit-overview');
  const summary = page.getByRole('region', { name: 'Summary', exact: true });
  const summaryCards = () => summary.locator('dl').evaluateAll((cards) => cards.map((card) => card.textContent));
  const expectedCards = ['Page views17Est. visitors2', 'Page views56Est. visitors2'];
  const checkNoOverflow = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  const checkCurrentTraffic = async () => {
    assert.deepEqual(await traffic.locator('dd').allTextContents(), ['56', '14']);
    assert.equal(await dailyViews.count(), 30);
    assert.equal(await dailyViews.first().locator('time').getAttribute('datetime'), date(29));
    assert.equal(await dailyViews.last().locator('time').getAttribute('datetime'), today);
    assert.deepEqual(await rankings.locator('strong').allTextContents(), ['30', '17', '9']);
    assert.equal(await rankings.first().locator('b').textContent(), 'Resume');
    assert.equal(await next.getAttribute('aria-disabled'), 'true');
    assert.equal(await next.getAttribute('href'), null);
  };
  const checkNoJournal = async () => {
    assert.equal(await page.getByText('Visit journal', { exact: true }).count(), 0);
    assert.equal(await page.locator('#visit-filters, #visit-results, .visit-table, .visit-detail').count(), 0);
  };
  await page.goto('/admin');
  await checkCursor();
  assert.equal(await nav.getByRole('link', { name: 'Projects' }).getAttribute('aria-current'), 'page');
  assert.equal(await removedActions.count(), 0);
  assert.equal(await page.getByRole('link', { name: 'Metrics', exact: true }).count(), 0);
  await nav.getByRole('link', { name: 'Visits' }).press('Enter');
  await page.waitForURL('**/admin/visits');
  await checkCursor();
  await checkNoJournal();
  assert.equal(await traffic.getByText('How traffic is counted').count(), 0);
  assert.equal(await nav.getByRole('link', { name: 'Visits' }).getAttribute('aria-current'), 'page');
  assert.equal(await removedActions.count(), 0);
  await checkCurrentTraffic();
  assert.equal(await page.getByText('Updated at', { exact: false }).count(), 0);
  assert.equal(await page.getByText(/\b7 days\b/).count(), 0);
  assert.equal(await traffic.getByText('Daily totals', { exact: true }).count(), 0);
  assert.equal(await traffic.locator('table').count(), 0);
  assert.equal(await audience.isVisible(), true);
  assert.deepEqual(await summaryCards(), expectedCards);
  assert.equal(await visitOverview.getByRole('heading', { name: 'Top 5 by page views', exact: true }).isVisible(), true);
  for (const [name, labels, views] of [
    ['Referring sites', ['No referrer', 'https://fieldnotes.test'], ['21', '7']],
    ['Countries', ['Canada', 'Finland'], ['18', '10']],
    ['Devices', ['Desktop', 'Mobile'], ['18', '10']],
    ['Browsers', ['Chrome', 'Safari'], ['18', '10']],
    ['Site languages', ['English', 'Russian'], ['20', '8']],
  ] as const) {
    const group = visitOverview.locator('.visit-rank-grid > section').filter({ has: page.getByRole('heading', { name, exact: true }) });
    const rows = group.getByRole('listitem');
    assert.deepEqual(await rows.locator('span').allTextContents(), labels);
    assert.deepEqual(await rows.locator('b').allTextContents(), views);
  }
  assert.equal(await page.locator('main main').count(), 0);
  const trend = page.getByRole('img', { name: /^Daily estimated visitors from detailed visits/ });
  assert.equal(await trend.locator('polyline').count(), 1);
  assert.equal(await trend.locator('circle').count(), overview.daily.length);
  assert.equal(await trend.locator('rect').count(), 0);
  const visitorEstimates = page.getByText('Daily visitor estimates', { exact: true });
  await visitorEstimates.press('Space');
  const dailyEstimates = page.locator('details').filter({ has: visitorEstimates });
  await dailyEstimates.getByRole('columnheader', { name: 'Est. visitors' }).waitFor();
  assert.deepEqual(await dailyEstimates.getByRole('cell').allTextContents(), ['2']);
  await visitorEstimates.press('Enter');
  assert.equal(await dailyEstimates.getByRole('columnheader', { name: 'Est. visitors' }).isVisible(), false);
  assert.equal(overviewReads, 1);
  assert.equal(metricsReads, 1);
  console.log('PASS desktop navigation, 30-day traffic, Audience rankings, keyboard disclosure of visitor estimates, no journal UI');

  await page.setViewportSize({ width: 320, height: 780 });
  await visitorEstimates.press('Space');
  await checkNoOverflow();
  await visitorEstimates.press('Enter');
  await previous.press('Enter');
  await page.waitForURL('**/admin/visits?offset=1');
  await checkNoJournal();
  assert.equal(await dailyViews.count(), 30);
  assert.equal(await dailyViews.first().locator('time').getAttribute('datetime'), date(59));
  assert.equal(await dailyViews.last().locator('time').getAttribute('datetime'), date(30));
  assert.deepEqual(await dailyViews.locator('b').allTextContents(), ['3', ...Array(28).fill('0'), '40']);
  assert.deepEqual(await traffic.locator('dd').allTextContents(), ['43', '5']);
  assert.deepEqual(await rankings.locator('strong').allTextContents(), ['40', '3']);
  assert.equal(await audience.count(), 0);
  assert.equal(await visitOverview.count(), 0);
  assert.equal(await summary.count(), 0);
  assert.equal(overviewReads, 1);
  await checkNoOverflow();
  await next.press('Enter');
  await page.waitForURL('**/admin/visits');
  await checkCurrentTraffic();
  assert.deepEqual(await summaryCards(), expectedCards);
  await page.goto('/admin/visits?offset=999');
  assert.equal(await previous.getAttribute('aria-disabled'), 'true');
  assert.equal(await previous.getAttribute('href'), null);
  assert.equal(await next.getAttribute('href'), '/admin/visits?offset=11');
  assert.ok([6, 7].includes(await dailyViews.count()));
  await checkNoOverflow();
  await nav.getByRole('link', { name: 'Projects' }).click();
  await page.locator('[data-admin-app]').waitFor();
  await checkNoOverflow();
  captureEnabled = false;
  await nav.getByRole('link', { name: 'Visits' }).click();
  const pausedNotice = page.getByText('Detailed visit capture is paused.', { exact: false });
  await pausedNotice.waitFor();
  assert.equal(await audience.isVisible(), true);
  assert.deepEqual(await summaryCards(), expectedCards);
  overviewEmpty = true;
  captureEnabled = true;
  await page.goto('/admin/visits');
  await page.getByText('No detailed visits in this period.', { exact: true }).waitFor();
  assert.equal(await audience.isVisible(), true);
  assert.equal(await visitOverview.getByRole('heading', { name: 'Countries', exact: true }).count(), 0);
  assert.equal(await page.locator('.visit-metrics strong').innerText(), '0');
  await checkCurrentTraffic();
  captureEnabled = false;
  await page.goto('/admin/visits');
  assert.equal(await pausedNotice.count(), 0);
  assert.equal(await audience.count(), 0);
  assert.equal(await visitOverview.count(), 0);
  assert.equal(await summary.count(), 0);
  await checkCurrentTraffic();
  await checkNoJournal();
  captureEnabled = true;
  overviewEmpty = false;
  console.log('PASS 320px overflow, keyboard navigation to older and newer periods, boundary controls, populated paused and empty states');

  metricsAllowed = false;
  const allowedReads = metricsReads;
  await page.goto('/admin/visits');
  assert.equal(await traffic.count(), 0);
  assert.deepEqual(await summaryCards(), Array(2).fill('Est. visitors2'));
  assert.equal(metricsReads, allowedReads);
  metricsAllowed = true;
  console.log('PASS denied metrics are not read or shown; detailed estimates remain visible');

  const allowedOverviewReads = overviewReads;
  for (const denied of ['visitor', 'read-only'] as const) {
    access = denied;
    await page.goto('/admin/visits');
    await page.locator(denied === 'visitor' ? '[data-admin-login]' : '#admin-unauthorized-logout').waitFor();
    assert.equal(await page.locator('[data-visits-board]').count(), 0);
  }
  assert.equal(overviewReads, allowedOverviewReads);
  assert.equal(metricsReads, allowedReads);
  assert.equal(journalReads, 0);
  assert.deepEqual(errors, []);
  console.log('PASS visitor login and access-denied views on GET; no journal reads, unexpected requests or page errors');
} finally {
  await browser.close();
  server.stop(true);
}
