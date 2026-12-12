import { expect, test } from 'bun:test';
import { createSessionToken, SESSION_COOKIE, type VisitInput } from '@bg/core';
import { normalizeIp, normalizeRoutableIp } from './routable-ip';
import { VisitRecorder } from './visit-recorder';

const ip = '192.0.2.42';
const ua = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36';
const html = () => new Response('<!doctype html>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
const request = (path = '/projects/42', init?: RequestInit) => new Request(`https://portfolio.example${path}`, init);
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

function captureVisits() {
  const visits: VisitInput[] = [];
  const recorder = new VisitRecorder({
    record: async (visit) => visits.push(visit),
    setGeography: async () => {},
  });
  return { visits, recorder };
}

test('snapshots normalized visit data without copying URL credentials, query strings or fragments', async () => {
  const { visits, recorder } = captureVisits();
  const req = request('/projects/42?token=private#hidden', {
    headers: {
      'User-Agent': ua,
      Referer: 'https://alice:private@referrer.example:8443/path?q=private#hidden',
      Cookie: 'lang=ru',
    },
  });

  expect(recorder.observe(req, html(), '::ffff:192.0.2.42')).toBeUndefined();
  req.headers.set('User-Agent', 'Changed after observation');
  expect(visits).toHaveLength(0);
  await turn();

  expect(visits).toEqual([
    {
      ip,
      path: '/projects/42',
      referrer: 'https://referrer.example:8443/path',
      userAgent: ua,
      language: 'ru',
      browser: 'Chrome',
      device: 'Mobile',
    },
  ]);
});

test('bounds stored metadata, discards non-web or overlong referrers and ignores overlong paths', async () => {
  const { visits, recorder } = captureVisits();
  recorder.observe(request('/', { headers: { Referer: 'file:///local', 'User-Agent': 'x'.repeat(10_000) } }), html(), 'bad');
  recorder.observe(request('/', { headers: { Referer: `https://referrer.example/${'y'.repeat(10_000)}` } }), html(), '127.0.0.1');
  recorder.observe(request(`/${'p'.repeat(10_000)}`), html(), ip);
  await turn();

  expect(visits).toHaveLength(2);
  expect(visits[0]).toMatchObject({ ip: null, referrer: null, userAgent: 'x'.repeat(1024), language: 'en' });
  expect(visits[1]).toMatchObject({ ip: '127.0.0.1', referrer: null });
});

test('excludes HEAD, 404, non-HTML, obvious bots and only genuinely signed owner sessions', async () => {
  const previous = process.env.ADMIN_SECRET;
  const secret = 'synthetic-owner-secret';
  process.env.ADMIN_SECRET = secret;
  try {
    const { visits, recorder } = captureVisits();
    const valid = `${SESSION_COOKIE}=${createSessionToken(secret)}`;
    const forged = `${SESSION_COOKIE}=${createSessionToken('different-synthetic-secret')}`;
    const expired = `${SESSION_COOKIE}=${createSessionToken(secret, 0)}`;
    recorder.observe(request('/', { headers: { Cookie: valid } }), html(), ip);
    recorder.observe(request('/head', { method: 'HEAD' }), html(), ip);
    recorder.observe(request('/missing'), new Response(null, { status: 404, headers: { 'Content-Type': 'text/html' } }), ip);
    recorder.observe(request('/json'), Response.json({}), ip);
    recorder.observe(request('/bot', { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ExampleBot/1.0)' } }), html(), ip);
    recorder.observe(request('/forged', { headers: { Cookie: forged } }), html(), ip);
    recorder.observe(request('/expired', { headers: { Cookie: expired } }), html(), ip);
    await turn();

    expect(visits.map((visit) => visit.path)).toEqual(['/forged', '/expired']);
  } finally {
    if (previous === undefined) delete process.env.ADMIN_SECRET;
    else process.env.ADMIN_SECRET = previous;
  }
});

test('drops saturated loads rather than saving them later and accepts new loads once writes finish', async () => {
  const pending = Promise.withResolvers<number>();
  const drained = Promise.withResolvers<void>();
  const visits: VisitInput[] = [];
  const recorder = new VisitRecorder({
    record: (visit) => {
      visits.push(visit);
      if (visits.length === 32) drained.resolve();
      return pending.promise;
    },
    setGeography: async () => {},
  });

  for (let n = 0; n < 1000; n++) recorder.observe(request(`/projects/${n}`), html(), ip);
  await turn();
  expect(visits).toHaveLength(4);

  pending.resolve(1);
  await drained.promise;
  expect(visits.map((visit) => visit.path)).toEqual(Array.from({ length: 32 }, (_, n) => `/projects/${n}`));
  recorder.observe(request('/resume'), html(), ip);
  await turn();
  expect(visits).toHaveLength(33);
  expect(visits.at(-1)?.path).toBe('/resume');
});

test('enriches only a committed visit with a routable IP and retains the insert when the provider fails', async () => {
  const pending = Promise.withResolvers<number>();
  const providerCalls: string[] = [];
  const updates: number[] = [];
  const visits: VisitInput[] = [];
  const routed = '2abc:abcd:1234::42';
  const failing = '2abc:abcd:1234::43';
  const recorder = new VisitRecorder(
    {
      record: (visit) => {
        visits.push(visit);
        return visit.ip === routed ? pending.promise : Promise.resolve(52);
      },
      setGeography: async (id) => void updates.push(id),
    },
    async (address) => {
      providerCalls.push(address);
      if (address === failing) throw new Error('synthetic provider failure');
      return { country: 'Example', city: null };
    },
  );

  recorder.observe(request(), html(), routed);
  recorder.observe(request(), html(), '::1');
  await turn();
  expect(providerCalls).toEqual([]);
  expect(visits.map((visit) => visit.ip)).toEqual([routed, '::1']);
  pending.resolve(51);
  await turn();
  expect(updates).toEqual([51]);

  recorder.observe(request(), html(), failing);
  await turn();
  expect(providerCalls).toEqual([routed, failing]);
  expect(visits.at(-1)?.ip).toBe(failing);
  expect(updates).toEqual([51]);
});

test('normalizes valid IPv4 and IPv6 consistently without weakening the disclosure filter', () => {
  for (const [source, canonical] of [
    ['192.0.2.42', '192.0.2.42'],
    ['0:0:0:0:0:FFFF:C000:022A', '192.0.2.42'],
    ['2001:0DB8:0000:0000:0000:0001:0000:0042', '2001:db8::1:0:42'],
    ['::FFFF:0:0', '0.0.0.0'],
    ['::1', '::1'],
  ]) {
    expect(normalizeIp(source)).toBe(canonical);
    expect(normalizeIp(canonical)).toBe(canonical);
    expect(normalizeRoutableIp(source)).toBeNull();
  }
  for (const invalid of ['127.1', '01.2.3.4', 'fe80::1%lo', '[::1]', '192.0.2.42, 192.0.2.43', '192.0.2.42:1234']) {
    expect(normalizeIp(invalid)).toBeNull();
  }
});
