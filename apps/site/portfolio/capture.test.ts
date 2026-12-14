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
