import { expect, jest, test } from 'bun:test';
import { createGeoIpLookup } from './geo-ip';

const GEOGRAPHY = { country: 'Australia', city: 'Sydney' };

function geoResponse(fields: Record<string, unknown> = {}) {
  return Response.json({
    ipVersion: 4,
    ipAddress: '1.1.1.1',
    latitude: -33.87,
    longitude: 151.21,
    countryName: 'Australia',
    countryCode: 'AU',
    timeZone: ['Australia/Sydney'],
    zipCode: '2000',
    cityName: 'Sydney',
    regionName: 'New South Wales',
    isProxy: false,
    continent: 'Oceania',
    continentCode: 'OC',
    ...fields,
  });
}

function fixture(reply: (request: Request, index: number) => Response | Promise<Response> = () => geoResponse()) {
  const requests: Request[] = [];
  const start = Date.UTC(2026, 11, 11, 12);
  let now = start;
  const lookup = createGeoIpLookup({
    now: () => now,
    fetch: async (url, init) => {
      const request = new Request(url, init);
      const index = requests.length;
      requests.push(request);
      return reply(request, index);
    },
  });
  return {
    lookup,
    requests,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

test.each([
  '',
  'example.com',
  'https://8.8.8.8',
  '8.8.8.8/path',
  '8.8.8.8?x=1',
  '8.8.8.8#fragment',
  '8.8.8.8:443',
  '8.8.8.8\n',
  '08.8.8.8',
  '8.8',
  '8.8.8.256',
  '0.1.2.3',
  '10.0.0.1',
  '100.64.0.1',
  '100.127.255.255',
  '127.0.0.1',
  '169.254.1.1',
  '172.31.255.255',
  '192.0.0.3',
  '192.0.2.1',
  '192.31.196.1',
  '192.52.193.1',
  '192.88.99.1',
  '192.168.0.1',
  '192.175.48.1',
  '198.19.255.255',
  '198.51.100.1',
  '203.0.113.1',
  '224.0.0.1',
  '240.0.0.1',
  '255.255.255.255',
  '::',
  '::1',
  '::8.8.8.8',
  '::ffff:127.0.0.1',
  '0:0:0:0:0:FFFF:C0A8:101',
  '64:ff9b::808:808',
  '100::1',
  '2001::1',
  '2001:1ff::1',
  '2001:20::1',
  '2001:db8::1',
  '2002:808:808::1',
  '2620:4f:8000::1',
  '3ffe::1',
  '3fff:fff::1',
  'fc00::1',
  'fd00::1',
  'fe80::1',
  'fe80::1%eth0',
  'fec0::1',
  'ff02::1',
  '2606:4700::1%eth0',
  '[2606:4700::1]',
  '2606:4700:::1',
])('does not disclose invalid or non-routable address %j', async (ip) => {
  const { lookup, requests } = fixture();
  expect(await lookup(ip)).toBeNull();
  expect(requests).toHaveLength(0);
});

test.each([
  ['1.1.1.1', '1.1.1.1'],
  ['100.128.0.1', '100.128.0.1'],
  ['172.32.0.1', '172.32.0.1'],
  ['::fFfF:8.8.4.4', '8.8.4.4'],
  ['0:0:0:0:0:FFFF:0808:0404', '8.8.4.4'],
  ['::ffff:100.128.0.0', '100.128.0.0'],
  ['2001:200::1', '2001:200::1'],
  ['2606:4700:0000:0000:0000:0000:0000:1111', '2606:4700::1111'],
  ['2A00:1450:400F:0804:0000:0000:0000:200E', '2a00:1450:400f:804::200e'],
])('sends %s as canonical %s to the fixed provider only', async (ip, normalized) => {
  const { lookup, requests } = fixture();
  expect(await lookup(ip)).toEqual(GEOGRAPHY);
  expect(requests).toHaveLength(1);
  const [request] = requests;
  expect(request.url).toBe(`https://free.freeipapi.com/api/v1/json/${normalized}`);
  expect(request.method).toBe('GET');
  expect(request.redirect).toBe('error');
  expect(request.headers.has('referer')).toBe(false);
  expect(request.headers.has('user-agent')).toBe(false);
  expect(request.body).toBeNull();
});

test.each([
  [
    { countryName: ' Australia ', cityName: undefined },
    { country: 'Australia', city: null },
  ],
  [
    { countryName: 7, cityName: ' Sydney ' },
    { country: null, city: 'Sydney' },
  ],
  [
    { countryName: 'Australia', cityName: 'x'.repeat(129) },
    { country: 'Australia', city: null },
  ],
  [{ countryName: 'x'.repeat(129), cityName: null }, null],
  [{ countryName: ' ', cityName: 'Syd\0ney' }, null],
] as const)('uses only bounded, nonempty string geography (#%#)', async (fields, geography) => {
  const { lookup } = fixture(() => geoResponse(fields));
  expect(await lookup('1.1.1.1')).toEqual(geography);
});

test('shares pending and cached results across equivalent spellings without bypassing the concurrency cap', async () => {
  const pending = Promise.withResolvers<void>();
  const { lookup, requests } = fixture(() => pending.promise.then(() => geoResponse()));
  const first = lookup('8.8.4.4');
  const otherLookups = ['1.1.1.1', '1.0.0.1', '8.8.8.8'].map(lookup);
  const duplicate = lookup('::ffff:808:404');
  const skipped = await lookup('9.9.9.9');
  expect(skipped).toBeNull();
  expect(requests).toHaveLength(4);
  pending.resolve();
  const lookups = [first, duplicate, ...otherLookups];
  expect(await Promise.all(lookups)).toEqual(Array(5).fill(GEOGRAPHY));
  expect(await lookup('::ffff:8.8.4.4')).toEqual(GEOGRAPHY);
  expect(requests).toHaveLength(4);
  expect(await lookup('9.9.9.9')).toEqual(GEOGRAPHY);
  expect(requests).toHaveLength(5);
});

test('reuses success for one hour from completion, then refreshes it', async () => {
  const pending = Promise.withResolvers<Response>();
  const { lookup, requests, advance } = fixture((_, index) => (index === 0 ? pending.promise : geoResponse({ cityName: 'Melbourne' })));
  const first = lookup('1.1.1.1');
  advance(100);
  pending.resolve(geoResponse());
  expect(await first).toEqual(GEOGRAPHY);
  advance(3_599_999);
  expect(await lookup('::ffff:101:101')).toEqual(GEOGRAPHY);
  expect(requests).toHaveLength(1);
  advance(1);
  expect(await lookup('1.1.1.1')).toEqual({ country: 'Australia', city: 'Melbourne' });
  expect(requests).toHaveLength(2);
});

test.each([
  ['malformed JSON', () => new Response('{not json')],
  ['an oversized response', () => geoResponse({ extra: 'x'.repeat(16_384) })],
  ['an unusable response', () => Response.json({ countryName: '', cityName: [] })],
  ['a fetch rejection', () => Promise.reject(new Error('offline'))],
  ['a provider failure status', () => new Response('unavailable', { status: 503 })],
  ['a redirect', () => Response.redirect('https://elsewhere.test/')],
] as const)('negative-caches %s for 30 seconds without retrying', async (_, failure) => {
  const { lookup, requests, advance } = fixture((_, index) => (index === 0 ? failure() : geoResponse()));
  expect(await lookup('1.1.1.1')).toBeNull();
  advance(29_999);
  expect(await lookup('::ffff:1.1.1.1')).toBeNull();
  expect(requests).toHaveLength(1);
  advance(1);
  expect(await lookup('1.1.1.1')).toEqual(GEOGRAPHY);
  expect(requests).toHaveLength(2);
});

test('aborts a stalled fetch or response body in one second and releases the pending lookup', async () => {
  let bodyCanceled = false;
  const bodyStalls = () =>
    new Response(
      new ReadableStream<Uint8Array>({
        start: (stream) => stream.enqueue(new Uint8Array([123])),
        cancel: () => {
          bodyCanceled = true;
        },
      }),
    );
  const { lookup, requests, advance } = fixture((_, index) => {
    if (index === 0) return new Promise<Response>(() => {});
    if (index === 1) return bodyStalls();
    return geoResponse();
  });
  const began = performance.now();
  expect(await Promise.all([lookup('1.1.1.1'), lookup('8.8.8.8')])).toEqual([null, null]);
  const elapsed = performance.now() - began;
  expect(elapsed).toBeGreaterThanOrEqual(900);
  expect(elapsed).toBeLessThan(2000);
  expect(requests).toHaveLength(2);
  expect(requests.every(({ signal }) => signal.aborted)).toBe(true);
  expect(bodyCanceled).toBe(true);
  expect(await lookup('8.8.8.8')).toBeNull();
  expect(requests).toHaveLength(2);
  advance(30_000);
  expect(await lookup('8.8.8.8')).toEqual(GEOGRAPHY);
});

test('one idle timer removes failed and successful lookups at their deadlines without another request', async () => {
  jest.useFakeTimers();
  try {
    const { lookup, requests, advance } = fixture((_, index) => (index === 1 ? new Response(null, { status: 503 }) : geoResponse()));
    expect(await lookup('1.1.1.1')).toEqual(GEOGRAPHY);
    expect(await lookup('8.8.8.8')).toBeNull();
    expect(jest.getTimerCount()).toBe(1);
    advance(30_000);
    jest.advanceTimersByTime(30_000);
    expect(jest.getTimerCount()).toBe(1);
    advance(-30_000);
    expect(await lookup('8.8.8.8')).toEqual(GEOGRAPHY);
    expect(await lookup('1.1.1.1')).toEqual(GEOGRAPHY);
    expect(requests).toHaveLength(3);
    advance(3_600_000);
    jest.advanceTimersByTime(3_600_000);
    expect(jest.getTimerCount()).toBe(0);
    advance(-3_600_000);
    expect(await lookup('1.1.1.1')).toEqual(GEOGRAPHY);
    expect(requests).toHaveLength(4);
  } finally {
    jest.useRealTimers();
  }
});

test('bounds the cache without discarding recent entries', async () => {
  const { lookup, requests, advance } = fixture();
  for (let index = 0; index < 256; index++) {
    expect(await lookup(`11.0.0.${index}`)).toEqual(GEOGRAPHY);
    advance(1_200);
  }
  expect(await lookup('11.0.0.0')).toEqual(GEOGRAPHY);
  expect(requests).toHaveLength(256);
  expect(await lookup('11.0.1.0')).toEqual(GEOGRAPHY);
  advance(1_200);
  expect(await lookup('11.0.0.0')).toEqual(GEOGRAPHY);
  expect(requests).toHaveLength(257);
  expect(await lookup('11.0.0.1')).toEqual(GEOGRAPHY);
  expect(requests).toHaveLength(258);
});

test('stays below both provider quotas in rolling windows and does not enqueue blocked requests', async () => {
  const { lookup, requests, advance } = fixture();
  const denied = '9.9.9.9';
  for (let burst = 0; burst < 5; burst++) {
    for (let index = 1; index <= 9; index++) {
      expect(await lookup(`11.0.${burst}.${index}`)).toEqual(GEOGRAPHY);
    }
    expect(await lookup('11.0.0.1')).toEqual(GEOGRAPHY);
    expect(await lookup(denied)).toBeNull();
    advance(9_000);
    expect(await lookup(denied)).toBeNull();
    expect(requests).toHaveLength(9 * (burst + 1));
    advance(1_000);
  }
  for (let index = 1; index <= 5; index++) {
    expect(await lookup(`11.0.5.${index}`)).toEqual(GEOGRAPHY);
  }
  expect(await lookup(denied)).toBeNull();
  advance(9_000);
  expect(await lookup(denied)).toBeNull();
  expect(requests).toHaveLength(50);
  advance(1_000);
  expect(await lookup(denied)).toEqual(GEOGRAPHY);
  expect(requests).toHaveLength(51);
});

test.each([
  ['delta seconds', () => '42', 42_000],
  ['HTTP date', (start: number) => new Date(start + 48_000).toUTCString(), 48_000],
  ['no header', () => null, 30_000],
  ['a malformed header', () => 'later', 30_000],
  ['a non-HTTP date', () => '2027-01-01', 30_000],
] as const)('backs off globally on 429 with %s and does not retry on its own', async (_, retryAfter, cooldown) => {
  const start = Date.UTC(2026, 11, 11, 12);
  const { lookup, requests, advance } = fixture((_, index) => {
    if (index !== 1) return geoResponse();
    const header = retryAfter(start);
    return new Response('rate limited', { status: 429, headers: header === null ? {} : { 'Retry-After': header } });
  });
  expect(await lookup('1.1.1.1')).toEqual(GEOGRAPHY);
  expect(await lookup('8.8.8.8')).toBeNull();
  advance(cooldown - 1);
  expect(await lookup('1.1.1.1')).toEqual(GEOGRAPHY);
  expect(await lookup('9.9.9.9')).toBeNull();
  expect(requests).toHaveLength(2);
  advance(1);
  expect(await lookup('9.9.9.9')).toEqual(GEOGRAPHY);
  expect(requests).toHaveLength(3);
});
