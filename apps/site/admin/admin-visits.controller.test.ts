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
  sources: [],
  devices: [],
  languages: [],
};
const row = {
  id: 5,
  visitedAt: new Date('2026-12-10T00:01:05Z'),
  ip: '192.0.2.7',
  path: '/<img>',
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
        return overview;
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

  test('owner document is English, queries after access, escapes hostile text on both reads', async () => {
    const { controller, calls } = fixture();
    const html = await privateBody(await controller.page(new Request(url, { headers: { cookie: 'lang=ru' } })), 200);
    expect(html).toContain('lang="en"');
    expect(html).toContain('Daily totals');
    expect(html).not.toContain('Daily counts');
    expect(html).not.toContain('@view-transition');
    expect(calls[0]).toBe('access');
    for (const body of [html, await privateBody(await controller.journal(post()), 200)]) {
      expect(body).toContain('&lt;/script&gt;&lt;img src=x&gt;');
      expect(body).toContain('&lt;svg&gt;');
      expect(body).not.toContain('<img src=x>');
      expect(body).not.toContain('href="https://example.test');
    }
  });

  test('uses one 30-date UTC read per page for all cards and the selected period, excluding PDF from page views', async () => {
    const { controller, metricRanges } = fixture('editor', false, undefined, true, false);
    setSystemTime(new Date('2026-03-01T00:01:00Z'));
    try {
      for (const [query, views, pdf] of [
        ['', 20, 17],
        ['?days=30', 75, 48],
      ] as const) {
        const html = await privateBody(await controller.page(new Request(`${url}${query}`)), 200);
        expect(html).toContain(`>${views}</dd>`);
        expect(html).toContain('Resume PDF requests');
        expect(html).toContain(`>${pdf}</dd>`);
        expect(html).toContain('Detailed visit capture is paused.');
        expect(html).toContain(row.ip);
        for (const [label, expected] of [
          ['Today', 8],
          ['Last 7 days', 20],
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
      ]);
    } finally {
      setSystemTime();
    }
  });

  test('an editor denied metrics still sees the detailed visits and journal without querying metrics', async () => {
    const { controller, calls, metricRanges } = fixture('editor', false, undefined, false);
    const html = await privateBody(await controller.page(new Request(`${url}?days=30`)), 200);
    expect(calls.slice(0, 2)).toEqual(['access', 'metrics access']);
    expect(metricRanges).toEqual([]);
    expect(html).not.toContain('Reporting period');
    expect(html).not.toContain('<dt>Page views</dt>');
    expect(html).toContain('<dt>Est. visitors</dt>');
    expect(html).toContain('Detailed visits');
    expect(html).toContain(row.ip);
    expect(await privateBody(await controller.journal(post()), 200)).toContain(row.ip);
    expect(calls.filter((call) => call === 'metrics access')).toHaveLength(1);
  });

  test('a metrics read failure does not substitute detailed view counts or hide estimates and journal', async () => {
    const { controller, metricRanges } = fixture('editor', false, undefined, true, true, true);
    const html = await privateBody(await controller.page(new Request(url)), 200);
    expect(metricRanges).toHaveLength(1);
    expect(html).toContain('Couldn’t load the traffic summary.');
    expect(html).not.toContain('<dt>Page views</dt>');
    expect(html).not.toContain('private database error');
    expect(html).toContain('<dt>Est. visitors</dt><dd>1</dd>');
    expect(html).toContain(row.ip);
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

  test('failed reads show local retry states, not zero totals or exception details', async () => {
    const { controller } = fixture('editor', true);
    const html = await privateBody(await controller.page(new Request(url)), 200);
    expect(html).toContain('Couldn’t load the traffic summary.');
    expect(html).toContain('Couldn’t load the detailed visit summary.');
    expect(html).toContain('Couldn’t load visits.');
    expect(html).not.toContain('private database error');
    expect(html).not.toContain('No detailed visits in this period.');
    await privateBody(await controller.journal(post()), 503);
  });
});
