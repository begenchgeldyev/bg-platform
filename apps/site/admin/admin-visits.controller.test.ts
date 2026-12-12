import { describe, expect, setSystemTime, test } from 'bun:test';
import type { ProjectAccess, VisitsJournalFilter, VisitsJournalPage, VisitsOverview } from '@bg/core';
import { AdminVisitsController } from './admin-visits.controller';

const url = 'http://localhost/admin/visits';
const counts = { views: 1, visitors: 1 };
const overview: VisitsOverview = {
  today: counts,
  last7Days: counts,
  last30Days: counts,
  onlineNow: 1,
  daily: [{ date: '2026-12-10', ...counts }],
  paths: [{ label: '/<img>', views: 1 }],
  sources: [{ label: 'https://aggregate.test/<img>', views: 1 }],
  countries: [{ label: 'Country <i>', views: 1 }],
  devices: [{ label: 'Desktop', views: 1 }],
  browsers: [{ label: 'Browser <b>', views: 1 }],
  languages: [{ label: 'en', views: 1 }],
};
const row = {
  id: 5,
  visitedAt: new Date('2026-12-10T00:01:05Z'),
  ip: '192.0.2.7',
  path: '/raw/<img>',
  referrer: 'https://example.test/"<svg>',
  userAgent: '</script><img src=x>',
  browser: 'Unknown',
  device: 'Desktop',
  language: 'en',
  city: null,
  country: null,
} satisfies VisitsJournalPage['rows'][number];

function fixture(
  access: ProjectAccess = 'editor',
  fail = false,
  trustCaddy?: boolean,
  canReadMetrics = true,
  visitsEnabled = true,
  failMetrics = fail,
  data = overview,
) {
  const calls: unknown[] = [];
  const metricRanges: [string, string][] = [];
  const controller = new AdminVisitsController({
    trustCaddy,
    visitsEnabled,
    canReadMetrics: async () => {
      calls.push('metrics access');
      return canReadMetrics;
    },
    metricsRepository: {
      async list(from, to) {
        metricRanges.push([from, to]);
        if (failMetrics) throw new Error('private database error');
        const day = (offset: number) => new Date(Date.parse(to) - offset * 86400000).toISOString().slice(0, 10);
        return [
          { day: to, path: '/', hits: 8, projectName: null },
          { day: day(6), path: '/projects', hits: 12, projectName: null },
          { day: day(7), path: '/resume', hits: 25, projectName: null },
          { day: from, path: '/resume', hits: 30, projectName: null },
          { day: day(1), path: '/resume.pdf', hits: 17, projectName: null },
          { day: day(29), path: '/resume.pdf', hits: 31, projectName: null },
          { day: day(-1), path: '/outside-range', hits: 100, projectName: null },
        ];
      },
    },
    projectAccess: async () => {
      calls.push('access');
      return access;
    },
    visitsRepository: {
      async getOverview() {
        calls.push('overview');
        if (fail) throw new Error('private database error');
        return data;
      },
      async listJournal(filter) {
        calls.push(filter);
        if (fail) throw new Error('private database error');
        return { rows: filter.path ? [] : [row], total: filter.path ? 0 : 1, page: 1 };
      },
    },
  });
  return { controller, calls, metricRanges };
}

function post(raw = '{}', headers: Record<string, string> = {}) {
  return new Request(url, {
    method: 'POST',
    headers: { origin: 'http://localhost', 'content-type': 'application/json', ...headers },
    body: raw,
  });
}

async function privateBody(response: Response, status: number) {
  expect(response.status).toBe(status);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('x-robots-tag')).toBe('noindex');
  return response.text();
}

describe('Admin Visits', () => {
  test.each(['visitor', 'read-only'] as const)('shows existing %s access flow; neither read queries analytics', async (access) => {
    const { controller, calls } = fixture(access);
    const html = await privateBody(await controller.page(new Request(url)), 200);
    expect(html).toContain(access === 'visitor' ? 'data-admin-login' : '[ACCESS RESTRICTED]');
    expect(html).not.toContain('data-visits-board');
    expect(await privateBody(await controller.journal(post()), access === 'visitor' ? 401 : 403)).not.toContain(row.ip);
    expect(calls).toEqual(['access', 'access']);
  });

  test.each(['visitor', 'read-only', 'editor'] as const)('HEAD for %s is bodyless and does not query data', async (access) => {
    const { controller, calls } = fixture(access);
    expect(await privateBody(await controller.page(new Request(url, { method: 'HEAD' })), 200)).toBe('');
    expect(calls).toEqual(['access']);
  });

  test('owner GET renders the English aggregate overview after access without querying or exposing raw visits', async () => {
    const { controller, calls } = fixture();
    const html = await privateBody(await controller.page(new Request(url, { headers: { cookie: 'lang=ru' } })), 200);
    expect(html).toContain('lang="en"');
    expect(html).toContain('Daily page views');
    expect(html).not.toContain('@view-transition');
    expect(html).toContain('<h2>Audience</h2>');
    expect(html).toContain('id="visit-overview"');
    expect(html).toContain('aria-label="Summary"');
    expect(html).toContain('<dt>Est. visitors</dt><dd>1</dd>');
    expect(html).toContain('<h3>Top 5 by page views</h3>');
    for (const [heading, label] of [
      ['Referring sites', 'https://aggregate.test/&lt;img&gt;'],
      ['Countries', 'Country &lt;i&gt;'],
      ['Devices', 'Desktop'],
      ['Browsers', 'Browser &lt;b&gt;'],
      ['Site languages', 'English'],
    ]) {
      expect(html).toContain(`<h4>${heading}</h4>`);
      expect(html).toContain(`<span>${label}</span><b>1</b>`);
    }
    expect(html).not.toContain('https://aggregate.test/<img>');
    expect(html).not.toContain('Country <i>');
    expect(html).not.toContain('Browser <b>');
    expect(html).not.toContain(row.ip);
    expect(html).not.toContain('/raw/');
    expect(html).not.toContain('https://example.test');
    expect(html).not.toContain('src=x');
    expect(html).not.toContain(`id="visit-${row.id}"`);
    expect(html).not.toContain('Visit journal');
    expect(calls).toEqual(['access', 'metrics access', 'overview']);
  });

  test('Audience omits Countries when no country is known', async () => {
    const { controller } = fixture('editor', false, undefined, true, true, false, { ...overview, countries: [] });
    const html = await privateBody(await controller.page(new Request(url)), 200);
    expect(html).toContain('<h2>Audience</h2>');
    expect(html).toContain('<h4>Browsers</h4>');
    expect(html).not.toContain('<h4>Countries</h4>');
  });

  test('authorized journal POST still returns only the escaped raw rows', async () => {
    const { controller, calls } = fixture();
    const response = await controller.journal(post());
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
    const html = await privateBody(response, 200);
    expect(html).toContain(`id="visit-${row.id}"`);
    expect(html).toContain(row.ip);
    expect(html).toContain('/raw/&lt;img&gt;');
    expect(html).toContain('&lt;/script&gt;&lt;img src=x&gt;');
    expect(html).toContain('&lt;svg&gt;');
    expect(html).not.toContain('<img src=x>');
    expect(html).not.toContain('href="https://example.test');
    expect(html).not.toContain('data-visits-board');
    expect(calls).toEqual(['access', {}]);
  });

  test('default and legacy queries use the latest 30 UTC dates for totals, rankings, bars and summary cards', async () => {
    const { controller, metricRanges } = fixture('editor', false, undefined, true, false);
    setSystemTime(new Date('2026-03-01T00:01:00Z'));
    try {
      for (const query of ['', '?days=7', '?days=30']) {
        const html = await privateBody(await controller.page(new Request(`${url}${query}`)), 200);
        expect(html).toContain('<dt>Page views</dt><dd>75</dd>');
        expect(html).toContain('<dt>Resume PDF requests</dt><dd>48</dd>');
        expect(html).toContain('<b>Resume</b><span>/resume</span></div><div><strong>55</strong>');
        expect(html).not.toContain('/outside-range');
        expect(html.match(/<time datetime=/g)).toHaveLength(30);
        expect(html).toContain('<time datetime="2026-01-31">Jan 31</time><b>30</b>');
        expect(html).toContain('href="/admin/visits?offset=1" aria-label="Previous period"');
        expect(html).toContain('aria-disabled="true" aria-label="Next period"');
        expect(html).not.toContain('Updated at');
        expect(html).not.toMatch(/\b7 days\b/);
        expect(html).not.toContain('Daily totals');
        expect(html).not.toContain('>Resume PDF</th>');
        expect(html).toContain('Detailed visit capture is paused.');
        expect(html).not.toContain(row.ip);
        for (const [label, expected] of [
          ['Today', 8],
          ['Last 30 days', 75],
        ] as const) {
          expect(html).toContain(
            `<h3>${label}</h3><dl><div><dt>Page views</dt><dd>${expected}</dd></div><div><dt>Est. visitors</dt><dd>1</dd>`,
          );
        }
      }
      expect(metricRanges).toEqual([
        ['2026-01-31', '2026-03-01'],
        ['2026-01-31', '2026-03-01'],
        ['2026-01-31', '2026-03-01'],
      ]);
    } finally {
      setSystemTime();
    }
  });

  test('historical windows do not overlap or query detailed visits, and leap-day retention includes the cutoff', async () => {
    const { controller, calls, metricRanges } = fixture();
    setSystemTime(new Date('2024-02-29T23:59:59Z'));
    try {
      const historical = await privateBody(await controller.page(new Request(`${url}?offset=1`)), 200);
      expect(historical).toContain('Jan 1, 2024');
      expect(historical).toContain('Jan 30, 2024');
      expect(historical.match(/<time datetime=/g)).toHaveLength(30);
      expect(historical).toContain('href="/admin/visits" aria-label="Next period"');
      expect(historical).not.toContain('id="visit-overview"');
      expect(historical).not.toContain('<h2>Audience</h2>');
      expect(calls).toEqual(['access', 'metrics access']);

      const earliest = await privateBody(await controller.page(new Request(`${url}?offset=99999999999999999999`)), 200);
      expect(earliest).toContain('Feb 28, 2023');
      expect(earliest).toContain('Mar 6, 2023');
      expect(earliest).toContain('<time datetime="2023-02-28">Feb 28</time>');
      expect(earliest.match(/<time datetime=/g)).toHaveLength(7);
      expect(earliest).toContain('aria-disabled="true" aria-label="Previous period"');

      for (const offset of ['-1', 'Infinity', '1e2', '1.5', '%2B1', '']) {
        const html = await privateBody(await controller.page(new Request(`${url}?offset=${offset}`)), 200);
        expect(html).toContain('id="visit-overview"');
      }
      expect(metricRanges).toEqual([
        ['2024-01-01', '2024-01-30'],
        ['2023-02-28', '2023-03-06'],
        ...Array(6).fill(['2024-01-31', '2024-02-29']),
      ]);
    } finally {
      setSystemTime();
    }
  });

  test('an editor denied metrics still sees detailed estimates on GET and can read the journal on POST', async () => {
    const { controller, calls, metricRanges } = fixture('editor', false, undefined, false);
    const html = await privateBody(await controller.page(new Request(`${url}?days=30`)), 200);
    expect(calls).toEqual(['access', 'metrics access', 'overview']);
    expect(metricRanges).toEqual([]);
    expect(html).not.toContain('Daily page views');
    expect(html).not.toContain('<dt>Page views</dt>');
    expect(html).toContain('<dt>Est. visitors</dt>');
    expect(html).toContain('<h2>Audience</h2>');
    expect(html).not.toContain(row.ip);
    expect(await privateBody(await controller.journal(post()), 200)).toContain(row.ip);
    expect(calls.filter((call) => call === 'metrics access')).toHaveLength(1);
  });

  test('historical GET with denied metrics renders neither traffic nor detailed estimates', async () => {
    const { controller, calls, metricRanges } = fixture('editor', false, undefined, false);
    const html = await privateBody(await controller.page(new Request(`${url}?offset=1`)), 200);
    expect(html).not.toContain('Daily page views');
    expect(html).not.toContain('id="visit-overview"');
    expect(metricRanges).toEqual([]);
    expect(calls).toEqual(['access', 'metrics access']);
  });

  test('a metrics read failure does not substitute detailed view counts or hide estimates', async () => {
    const { controller, metricRanges } = fixture('editor', false, undefined, true, true, true);
    const html = await privateBody(await controller.page(new Request(url)), 200);
    expect(metricRanges).toHaveLength(1);
    expect(html).toContain('Couldn’t load the traffic summary.');
    expect(html).not.toContain('<dt>Page views</dt>');
    expect(html).not.toContain('private database error');
    expect(html).toContain('<dt>Est. visitors</dt><dd>1</dd>');
    expect(html).not.toContain(row.ip);
  });

  test('validated exact filters are passed through without querying the overview', async () => {
    const { controller, calls } = fixture();
    const filter: VisitsJournalFilter = { from: '2024-02-29', to: '2024-03-01', ip: '2001:db8::1', path: '/projects', page: 2 };
    expect(await privateBody(await controller.journal(post(JSON.stringify(filter))), 200)).toContain('No visits match these filters.');
    expect(calls).toEqual(['access', filter]);
  });

  test('mapped IPv6 filters match the canonical stored IPv4', async () => {
    const { controller, calls } = fixture();
    await privateBody(await controller.journal(post('{"ip":"::ffff:192.0.2.7"}')), 200);
    expect(calls).toEqual(['access', { ip: '192.0.2.7' }]);
  });

  test('rejects invalid filters, bodies and origins before reading visits', async () => {
    const { controller, calls } = fixture();
    for (const request of [
      post('not json'),
      post('null'),
      post('[]'),
      post('{"page":-1}'),
      post('{"page":1.1}'),
      post('{"ip":"bad"}'),
      post('{"ip":"fe80::1%lo"}'),
      post('{"from":"2025-02-29"}'),
      post('{"from":"2025-12-20","to":"2025-12-19"}'),
      post('{"path":"//example.test"}'),
      post('{"path":"/projects?q=raw"}'),
      post('{"unknown":1}'),
      post('x'.repeat(9000)),
      post('{}', { 'content-length': '9000' }),
      post('{}', { 'content-type': 'text/plain' }),
      post('{}', { origin: 'https://evil.test' }),
      post('{}', { 'sec-fetch-site': 'cross-site' }),
      post('{}', { origin: '' }),
    ]) {
      const res = await controller.journal(request);
      expect(res.status).toBeGreaterThanOrEqual(400);
      await privateBody(res, res.status);
    }
    expect(calls.every((call) => call === 'access')).toBe(true);
  });

  test('direct mode ignores a spoofed forwarded scheme', async () => {
    const { controller, calls } = fixture();
    await privateBody(await controller.journal(post('{}', { origin: 'https://localhost', 'x-forwarded-proto': 'https' })), 403);
    await privateBody(await controller.journal(post('{}', { origin: 'http://localhost', 'x-forwarded-proto': 'https' })), 200);
    expect(calls).toEqual(['access', 'access', {}]);
  });

  test('trusted Caddy matches the HTTPS origin after TLS termination, not a sibling host or HTTP origin', async () => {
    const { controller, calls } = fixture('editor', false, true);
    for (const [origin, status] of [
      ['https://localhost', 200],
      ['http://localhost', 403],
      ['https://other.localhost', 403],
    ] as const) {
      await privateBody(
        await controller.journal(post('{}', { origin, 'x-forwarded-proto': 'https', 'sec-fetch-site': 'same-site' })),
        status,
      );
    }
    expect(calls).toEqual(['access', {}, 'access', 'access']);
  });

  test('failed current and historical reads retry the same normalized window', async () => {
    const { controller, calls } = fixture('editor', true);
    const html = await privateBody(await controller.page(new Request(`${url}?days=30`)), 200);
    const retry = '<a href="/admin/visits">Try again</a>';
    expect(html).toContain(`Couldn’t load the traffic summary. ${retry}`);
    expect(html).toContain(`Couldn’t load the detailed visit summary. ${retry}`);
    expect(html).not.toContain('private database error');
    expect(html).not.toContain('No detailed visits in this period.');
    expect(calls).toEqual(['access', 'metrics access', 'overview']);
    const historical = await privateBody(await controller.page(new Request(`${url}?offset=001`)), 200);
    expect(historical).toContain('Couldn’t load the traffic summary. <a href="/admin/visits?offset=1">Try again</a>');
    expect(historical).not.toContain('Couldn’t load the detailed visit summary.');
    expect(await privateBody(await controller.journal(post()), 503)).toBe('');
  });
});
