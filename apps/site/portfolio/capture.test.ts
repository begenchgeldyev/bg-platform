import { expect, test } from 'bun:test';
import type { Activity } from '@bg/core';
import { Capture, collectionMode } from './capture';

test('rejects unconfirmed clients and consumes a landing only once', async () => {
  const rows: Activity[] = [];
  const capture = new Capture(
    {
      append: async (row) => {
        rows.push(row);
        return true;
      },
      enrich: async () => {},
      gap: async () => {},
    },
    'a'.repeat(32),
  );
  const res = new Response('');
  capture.page(new Request('https://example.test/?utm_source=hh&private=data'), res, '/', null);
  expect(rows.length).toBe(0);
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
  const send = (token: string) =>
    capture.ingest(
      new Request('https://example.test/api/activity', {
        method: 'POST',
        headers: { cookie: token, origin: 'https://example.test', 'content-type': 'application/json' },
        body: '{"kind":"confirm"}',
      }),
      '192.0.2.1',
    );
  await send('');
  await send(cookie);
  await send(cookie);
  await Bun.sleep(10);
  expect(rows.length).toBe(1);
  expect(rows[0]).toMatchObject({ source: 'hh', ip: '192.0.2.1', path: '/' });
  expect(JSON.stringify(rows)).not.toContain('private');
});

test('the legacy switch alone never enables profiles or outbound GeoIP', () => {
  for (const master of ['0', '1'])
    for (const profiles of ['0', '1'])
      for (const geo of ['0', '1']) {
        const flags = { VISITS_ENABLED: master, VISITS_PROFILES_ENABLED: profiles, VISITS_GEOIP_ENABLED: geo };
        const enabled = master === '1' && profiles === '1';
        expect(collectionMode(flags)).toEqual({ enabled: false, geo: false });
        expect(collectionMode({ ...flags, VISITS_PROFILE_SECRET: 'a'.repeat(32) })).toEqual({ enabled, geo: enabled && geo === '1' });
      }
});

test('only issued page and configured links are accepted, and delayed samples keep observation time', async () => {
  const events: Activity[] = [];
  let now = Date.parse('2026-12-14T16:59:00Z');
  const capture = new Capture(
    {
      append: async (row) => {
        events.push(row);
        return true;
      },
      enrich: async () => {},
      gap: async () => {},
    },
    'k'.repeat(32),
    undefined,
    false,
    async (id) => (id === 3 ? { githubUrl: 'https://github.com/sample/project', liveUrl: null, isHidden: false } : null),
    () => now,
  );
  const res = new Response('');
  const origin = 'https://portfolio.example',
    path = '/projects/3';
  capture.page(new Request(origin + path), res, path, null);
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
  const page = res.headers.get('server-timing')?.split('"')[1];
  const send = (extra: Record<string, unknown>) =>
    capture.ingest(
      new Request(`${origin}/api/activity`, {
        method: 'POST',
        headers: { cookie, origin, 'content-type': 'application/json' },
        body: JSON.stringify({
          kind: 'action',
          id: crypto.randomUUID(),
          path,
          page,
          elapsed: 1000,
          control: 'github',
          destination: 'https://github.com/sample/project?ignored=private',
          ...extra,
        }),
      }),
      null,
    );
  expect((await send({ page: 'unissued' })).status).toBe(400);
  expect((await send({ path: '/projects/999' })).status).toBe(400);
  expect((await send({ destination: 'https://unrelated.test/secret' })).status).toBe(400);
  now += 15 * 60000;
  expect((await send({})).status).toBe(204);
  now += 2 * 60000;
  expect((await send({ kind: 'time', ms: 200, elapsed: 2000, focus: 300 })).status).toBe(204);
  expect(events.filter((e) => e.kind !== 'view').map((e) => [e.at, e.destination])).toEqual([
    [Date.parse('2026-12-14T16:59:01Z'), 'github.com/sample/project'],
    [Date.parse('2026-12-14T16:59:02Z'), undefined],
  ]);
  const listing = new Response('');
  capture.page(new Request(`${origin}/projects`, { headers: { cookie } }), listing, '/projects', null);
  const link = {
    path: '/projects',
    page: listing.headers.get('server-timing')?.split('"')[1],
    control: 'link',
    destination: 'https://github.com/search?q=secret',
  };
  expect((await send(link)).status).toBe(204);
  expect(events.at(-1)?.destination).toBe('github.com/search');
  expect((await send({ ...link, destination: 'https://github.com/search/private' })).status).toBe(400);
  expect((await send({ control: 'link', destination: link.destination })).status).toBe(400);
  expect((await send({ kind: 'time', ms: 500, focus: null })).status).toBe(204);
  expect(events.at(-1)?.focus).toBe(0);
  expect(JSON.stringify(events)).not.toContain('secret');
});
