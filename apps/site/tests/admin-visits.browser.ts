import assert from 'node:assert/strict';
import type { DailyMetric, ProjectAccess, VisitsJournalFilter, VisitsJournalPage, VisitsOverview } from '@bg/core';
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
let overviewReads = 0;
let metricsReads = 0;
const filters: VisitsJournalFilter[] = [];
let fail = false;
let delayedRead: Promise<void> | undefined;
const visits: VisitsJournalPage['rows'] = Array.from({ length: 28 }, (_, i) => ({
  id: 100 - i,
  views: i === 0 ? 26 : 1,
  visitedAt: new Date(Date.parse(`${today}T12:00:00Z`) - i * 1000),
  ip: i === 27 ? '192.0.2.24' : i === 1 || i === 2 ? null : `2001:db8::${i + 5}`,
  path: i === 27 ? '/resume' : `/projects/${'x'.repeat(160)}`,
  referrer: 'https://example.test/a<svg>',
  userAgent: `Mozilla/5.0 (Linux; Android 13; Pixel 7 Build/ABC) Chrome/120.1 Mobile </script><img src=x>${'z'.repeat(300)}`,
  browser: 'Chrome',
  device: 'Mobile',
  language: 'ru',
  country: 'Example',
  city: null,
}));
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
    async listHistory(visitId, filter) {
      if (fail) throw new Error('fixture unavailable');
      const group = visits.find((visit) => visit.id === visitId);
      assert.ok(group);
      const page = filter.page ?? 1;
      const rows = Array.from({ length: group.views }, (_, i) => ({
        ...group,
        id: i === 0 ? group.id : 50 - i,
        visitedAt: new Date(group.visitedAt.getTime() - (i ? 86_400_000 + i * 1000 : 0)),
      }));
      return { page, total: rows.length, rows: rows.slice((page - 1) * 25, page * 25) };
    },
    async listJournal(filter) {
      filters.push(filter);
      if (delayedRead) await delayedRead;
      if (fail) throw new Error('fixture unavailable');
      const rows = overviewEmpty
        ? []
        : visits.filter((r) => (!filter.ip || filter.ip === r.ip) && (!filter.path || filter.path === r.path));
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
  const page = await browser.newPage({ baseURL: server.url.toString(), hasTouch: true, viewport: { width: 1440, height: 950 } });
  page.setDefaultTimeout(4500);
  const errors: string[] = [];
  type Route = Parameters<Parameters<typeof page.route>[1]>[0];
  await page.route('**/*', (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const journalRead = req.method() === 'POST' && url.pathname === '/admin/visits' && !url.search;
    if (url.origin !== server.url.origin || !(journalRead || ['GET', 'HEAD'].includes(req.method()))) {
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
  const picker = traffic.getByRole('group', { name: 'Choose a page' });
  const pages = picker.getByRole('button');
  const calendar = traffic.locator('#traffic-calendar');
  const selectedViews = calendar.locator('[data-views]');
  const checkCalendar = async () => {
    const column = await dailyViews.first().evaluate((el: Element) => getComputedStyle(el).gridColumnStart);
    const first = await dailyViews.first().locator('time').getAttribute('datetime');
    assert.equal(Number(column), new Date(first).getUTCDay() || 7);
    assert.equal(await dailyViews.evaluateAll((items: Element[]) => items.every((el) => el.scrollWidth <= el.clientWidth)), true);
  };
  const audience = page.getByRole('heading', { name: 'Audience', exact: true });
  const visitOverview = page.locator('#visit-overview');
  const summary = visitOverview.locator('table');
  const summaryRows = () =>
    summary.locator('tbody tr').evaluateAll((rows: Element[]) => rows.map((row) => Array.from(row.children, (cell) => cell.textContent)));
  const expectedRows = [
    ['Today', '2', '17'],
    ['30 days', '2', '56'],
  ];
  const checkNoOverflow = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  const checkCurrentTraffic = async () => {
    assert.equal(await selectedViews.innerText(), '56 views');
    assert.equal(await traffic.locator('dd').innerText(), '14');
    await checkCalendar();
    assert.equal(await dailyViews.count(), 30);
    assert.equal(await dailyViews.first().locator('time').getAttribute('datetime'), date(29));
    assert.equal(await dailyViews.last().locator('time').getAttribute('datetime'), today);
    assert.deepEqual(await pages.locator('strong').allTextContents(), ['56', '30', '17', '9']);
    assert.deepEqual(await pages.locator('span').allTextContents(), ['All pages', 'Resume', 'Home', 'Projects']);
    assert.equal(await pages.first().getAttribute('aria-pressed'), 'true');
    assert.equal(await next.getAttribute('aria-disabled'), 'true');
    assert.equal(await next.getAttribute('href'), null);
  };
  const checkNoJournal = async () => {
    assert.equal(await page.getByText('Visit journal', { exact: true }).count(), 0);
    assert.equal(await page.locator('#visit-filters, #visit-results, .visit-timeline, .visit-detail').count(), 0);
  };
  await page.goto('/admin');
  await checkCursor();
  assert.equal(await nav.getByRole('link', { name: 'Projects' }).getAttribute('aria-current'), 'page');
  assert.equal(await removedActions.count(), 0);
  assert.equal(await page.getByRole('link', { name: 'Metrics', exact: true }).count(), 0);
  await nav.getByRole('link', { name: 'Visits' }).press('Enter');
  await page.waitForURL('**/admin/visits');
  await checkCursor();
  const history = page.getByRole('region', { name: 'Visit history' });
  const journal = page.locator('#visit-results');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const waitRange = (text: string) => journal.getByText(text, { exact: true }).waitFor();
  await waitRange('Rows 1–25 of 28');
  assert.equal(await journal.isVisible(), true);
  assert.deepEqual(filters, [{}]);
  assert.equal(await traffic.getByText('How traffic is counted').count(), 0);
  assert.equal(await nav.getByRole('link', { name: 'Visits' }).getAttribute('aria-current'), 'page');
  assert.equal(await removedActions.count(), 0);
  await checkCurrentTraffic();
  assert.equal(await page.getByText('Updated at', { exact: false }).count(), 0);
  assert.equal(await page.getByText(/\b7 days\b/).count(), 0);
  assert.equal(await traffic.getByText('Daily totals', { exact: true }).count(), 0);
  assert.equal(await traffic.locator('table').count(), 0);
  assert.equal(await audience.isVisible(), true);
  assert.deepEqual(await summaryRows(), expectedRows);
  assert.equal(await visitOverview.locator('details').count(), 0);
  assert.equal(await page.locator('main main').count(), 0);
  const checkAligned = async () => {
    const bounds = await page.locator('#visit-results, #visit-overview').evaluateAll((nodes: Element[]) =>
      nodes.map((node) => {
        const { top, bottom } = node.getBoundingClientRect();
        return [top, bottom];
      }),
    );
    assert.equal(bounds.length, 2);
    assert.deepEqual(bounds[0], bounds[1]);
  };
  await checkAligned();
  assert.ok(await journal.evaluate((el: Element) => el.scrollHeight > el.clientHeight && el.clientHeight <= 456));
  await journal.focus();
  await page.keyboard.press('PageDown');
  await page.waitForFunction(() => (document.getElementById('visit-results')?.scrollTop ?? 0) > 0);
  await journal.evaluate((el: Element) => {
    el.scrollTop = 0;
  });
  const peak = calendar.locator('[data-state=peak]');
  assert.equal(await peak.locator('time').getAttribute('datetime'), date(12));
  assert.equal(await calendar.locator('[data-activity]').innerText(), '3 active days');
  await pages.nth(1).press('Space');
  assert.equal(await selectedViews.innerText(), '30 views');
  assert.equal(await calendar.locator('[data-scope]').innerText(), '/resume · 54% of page views');
  assert.equal(await calendar.locator('[data-activity]').innerText(), '1 active day');
  assert.equal(await peak.locator('b').innerText(), '30');
  await pages.nth(2).click();
  assert.equal(await pages.nth(2).getAttribute('aria-pressed'), 'true');
  assert.equal(await selectedViews.innerText(), '17 views');
  assert.equal(await peak.locator('time').getAttribute('datetime'), today);
  assert.equal(await calendar.locator('[data-state=empty]').count(), 29);
  assert.equal(await traffic.locator('dd').innerText(), '14');
  assert.deepEqual(await summaryRows(), expectedRows);
  assert.deepEqual(filters, [{}]);
  await pages.first().press('Enter');
  await checkCurrentTraffic();
  assert.equal(overviewReads, 1);
  assert.equal(metricsReads, 1);
  console.log('PASS desktop navigation, traffic, aligned Audience summary and automatic journal');
  assert.equal(await journal.getByText('IP unavailable', { exact: true }).count(), 2);
  assert.ok((await journal.locator('.visit-entry').first().innerText()).includes('Pixel 7'));
  assert.ok((await journal.locator('.visit-entry').first().innerText()).includes('2001:db8::5'));
  assert.equal(await journal.locator('img,svg').count(), 0);
  await button('History').first().press('Enter');
  await waitRange('Visits 1–25 of 26');
  assert.equal(await button('Hide history').evaluate((e: Element) => e === document.activeElement), true);
  assert.equal(await history.locator('li').count(), 25);
  await checkAligned();
  assert.ok((await history.locator('li').first().textContent()).includes('Chrome 120.1'));
  assert.ok((await history.locator('li').last().textContent()).includes(date(1)));
  await history.getByText('User-Agent', { exact: true }).press('Space');
  assert.equal(await history.locator('details p').textContent(), visits[0].userAgent);
  assert.equal(await journal.locator('img,svg').count(), 0);
  await history.getByRole('button', { name: 'Next' }).press('Enter');
  await waitRange('Visits 26–26 of 26');
  assert.equal(await history.locator('li').count(), 1);
  assert.equal(await history.evaluate((e: Element) => e === document.activeElement), true);
  fail = true;
  await button('History').first().click();
  await history.getByRole('alert').waitFor();
  fail = false;
  await history.getByRole('button', { name: 'Try again' }).press('Enter');
  await waitRange('Visits 1–1 of 1');
  assert.equal(await history.count(), 1);
  await button('Hide history').press('Space');
  assert.equal(await journal.locator('[data-history] li').count(), 0);
  await button('Next').press('Space');
  await waitRange('Rows 26–28 of 28');
  assert.equal(await journal.evaluate((el: Element) => el.scrollTop), 0);
  assert.equal(await journal.evaluate((e: Element) => e === document.activeElement), true);
  assert.equal(await button('Next').isDisabled(), true);
  await button('Previous').press('Enter');
  await waitRange('Rows 1–25 of 28');
  const toggle = page.getByRole('button', { name: /^Filters/ });
  const dialog = page.getByRole('dialog', { name: 'Filter visits' });
  const ip = dialog.getByLabel('IP address', { exact: true });
  const path = dialog.getByLabel('Visited path', { exact: true });
  const focused = (element: Element) => element === document.activeElement;
  assert.equal(await dialog.isVisible(), false);
  assert.equal(await page.locator('#visit-filters').isVisible(), false);
  await toggle.press('Enter');
  assert.equal(await dialog.evaluate((el: Element) => el.matches(':modal')), true);
  assert.equal(await dialog.getByLabel('From').evaluate(focused), true);
  await ip.fill('192.0.2.24');
  await path.fill('/resume');
  await ip.press('Enter');
  await waitRange('Rows 1–1 of 1');
  assert.equal(await dialog.isVisible(), false);
  assert.equal(await journal.evaluate(focused), true);
  assert.equal(await toggle.locator('span').textContent(), '2');
  assert.equal(await button('History').count(), 1);
  await checkAligned();
  assert.deepEqual(filters.at(-1), { ip: '192.0.2.24', path: '/resume' });
  const readsBeforeCancel = filters.length;
  await toggle.click();
  assert.equal(await ip.inputValue(), '192.0.2.24');
  await ip.fill('192.0.2.33');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await toggle.evaluate(focused), true);
  assert.equal(filters.length, readsBeforeCancel);
  await waitRange('Rows 1–1 of 1');
  await toggle.click();
  assert.equal(await ip.inputValue(), '192.0.2.24');
  assert.equal(await path.inputValue(), '/resume');
  await ip.fill('192.0.2.33');
  await button('Apply filters').click();
  await waitRange('No visits match these filters.');
  await toggle.press('Space');
  await ip.fill('invalid');
  await button('Apply filters').press('Enter');
  await dialog.getByText('Enter a valid IP address.').waitFor();
  assert.equal(await ip.evaluate(focused), true);
  assert.equal(await ip.inputValue(), 'invalid');
  fail = true;
  await button('Clear filters').click();
  await dialog.getByText('Couldn’t load visits.', { exact: true }).waitFor();
  fail = false;
  await button('Try again').press('Enter');
  await waitRange('Rows 1–25 of 28');
  assert.equal(await toggle.locator('span').textContent(), '');
  assert.equal(await dialog.isVisible(), false);
  assert.equal(overviewReads, 1);
  assert.equal(metricsReads, 1);
  assert.equal(page.url(), new URL('/admin/visits', server.url).href);
  const delay = Promise.withResolvers<void>();
  delayedRead = delay.promise;
  try {
    await toggle.click();
    await path.fill('/resume');
    const sent = page.waitForRequest('**/admin/visits');
    await button('Apply filters').click();
    await sent;
    await button('Applying…').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('#visit-results[aria-busy]').waitFor({ state: 'detached' });
  } finally {
    delayedRead = undefined;
    delay.resolve();
  }
  await waitRange('Rows 1–25 of 28');
  assert.equal(await toggle.locator('span').textContent(), '');
  console.log('PASS grouped journal, keyboard details, paging, modal filters, cancellation and retry');

  await page.setViewportSize({ width: 320, height: 780 });
  await toggle.tap();
  await dialog.waitFor();
  assert.equal(await ip.inputValue(), '');
  assert.equal(await path.inputValue(), '');
  assert.equal(
    await dialog.evaluate((el: Element) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth),
    true,
  );
  await button('Close filters').tap();
  await dialog.waitFor({ state: 'hidden' });
  await toggle.tap();
  await dialog.waitFor();
  await page.touchscreen.tap(4, 4);
  await dialog.waitFor({ state: 'hidden' });
  await button('History').first().tap();
  await waitRange('Visits 1–25 of 26');
  await history.getByText('User-Agent', { exact: true }).click();
  await checkNoOverflow();
  await button('Hide history').tap();
  assert.equal(await history.count(), 0);
  assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
  const journalReads = filters.length;
  await checkNoOverflow();
  await previous.press('Enter');
  await page.waitForURL('**/admin/visits?offset=1');
  await checkNoJournal();
  assert.equal(filters.length, journalReads);
  assert.equal(await dailyViews.count(), 30);
  assert.equal(await dailyViews.first().locator('time').getAttribute('datetime'), date(59));
  assert.equal(await dailyViews.last().locator('time').getAttribute('datetime'), date(30));
  assert.deepEqual(await dailyViews.locator('b').allTextContents(), ['3', ...Array(28).fill('0'), '40']);
  assert.equal(await selectedViews.innerText(), '43 views');
  assert.equal(await traffic.locator('dd').innerText(), '5');
  assert.deepEqual(await pages.locator('strong').allTextContents(), ['43', '40', '3']);
  await pages.last().tap();
  assert.equal(await selectedViews.innerText(), '3 views');
  assert.equal(await peak.locator('time').getAttribute('datetime'), date(59));
  await checkCalendar();
  assert.equal(await audience.count(), 0);
  assert.equal(await visitOverview.count(), 0);
  assert.equal(await summary.count(), 0);
  assert.equal(overviewReads, 1);
  await checkNoOverflow();
  await next.press('Enter');
  await page.waitForURL('**/admin/visits');
  await checkCurrentTraffic();
  assert.deepEqual(await summaryRows(), expectedRows);
  await page.goto('/admin/visits?offset=999');
  assert.equal(await previous.getAttribute('aria-disabled'), 'true');
  assert.equal(await previous.getAttribute('href'), null);
  assert.equal(await next.getAttribute('href'), '/admin/visits?offset=11');
  assert.ok([6, 7].includes(await dailyViews.count()));
  await checkCalendar();
  assert.equal(await pages.count(), 1);
  assert.equal(await selectedViews.innerText(), '0 views');
  assert.equal(await peak.count(), 0);
  await checkNoOverflow();
  await nav.getByRole('link', { name: 'Projects' }).click();
  await page.locator('[data-admin-app]').waitFor();
  await checkNoOverflow();
  overviewEmpty = true;
  await nav.getByRole('link', { name: 'Visits' }).click();
  await visitOverview.getByText('Details for 0 of 56 page views').waitFor();
  assert.equal(await audience.isVisible(), true);
  assert.equal(await visitOverview.getByRole('heading', { name: 'Countries', exact: true }).count(), 0);
  assert.equal(await page.locator('.visit-live strong').innerText(), '0');
  await checkCurrentTraffic();
  await waitRange('No detailed visits in the last 30 days.');
  await checkNoOverflow();
  overviewEmpty = false;
  console.log('PASS 320px overflow, keyboard navigation to older and newer periods, boundary controls, empty Audience and journal');

  for (let i = 1; i < 10; i++) metrics.push({ day: date(i), path: '/', hits: 1, projectName: null });
  await page.goto('/admin/visits');
  await pages.filter({ hasText: 'Home' }).tap();
  assert.equal(await selectedViews.innerText(), '26 views');
  assert.equal(await calendar.locator('[data-activity]').innerText(), '10 active days');
  assert.equal(await calendar.locator('[data-state=active]').count(), 9);
  await checkCalendar();
  await checkNoOverflow();
  console.log('PASS sparse and busy periods, exact daily counts');

  metricsAllowed = false;
  const allowedReads = metricsReads;
  await page.goto('/admin/visits');
  assert.equal(await traffic.count(), 0);
  assert.deepEqual(await summaryRows(), [
    ['Today', '2'],
    ['30 days', '2'],
  ]);
  assert.equal(metricsReads, allowedReads);
  metricsAllowed = true;
  console.log('PASS denied metrics are not read or shown; detailed estimates remain visible');

  await waitRange('Rows 1–25 of 28');
  const allowedJournalReads = filters.length;
  access = 'read-only';
  await button('History').first().click();
  await page.getByText('Access denied.', { exact: false }).waitFor();
  assert.equal(await page.locator('#visit-results, #visit-filters').count(), 0);
  assert.ok(!(await page.locator('body').innerText()).includes('2001:db8::5'));
  const allowedOverviewReads = overviewReads;
  for (const denied of ['visitor', 'read-only'] as const) {
    access = denied;
    await page.goto('/admin/visits');
    await page.locator(denied === 'visitor' ? '[data-admin-login]' : '#admin-unauthorized-logout').waitFor();
    assert.equal(await page.locator('[data-visits-board]').count(), 0);
  }
  assert.equal(overviewReads, allowedOverviewReads);
  assert.equal(metricsReads, allowedReads);
  assert.equal(filters.length, allowedJournalReads);
  assert.deepEqual(errors, []);
  console.log('PASS visitor login and access-denied views on GET; no unexpected requests or page errors');
} finally {
  await browser.close();
  server.stop(true);
}
