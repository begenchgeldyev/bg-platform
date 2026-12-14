import { expect, test } from 'bun:test';
import { createSessionToken, SESSION_COOKIE, type VisitInput } from '@bg/core';
import { createSiteFetch, redirectLegacyMetrics } from './site-fetch';
import { VisitRecorder } from './visits/visit-recorder';

const peer = '192.0.2.42';
const socket = { requestIP: () => ({ address: peer }) };
const request = (path: string, init?: RequestInit) => new Request(`https://portfolio.example${path}`, init);
const html = (body: string) => new Response(body, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-Example': 'kept' } });
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

function fixture(visitRecorder: Pick<VisitRecorder, 'recordPage'>, trustCaddy = false) {
  const project = html('<!doctype html><title>Project</title>');
  const hidden = new Response('Not Found', { status: 404 });
  const calls: Array<[string, number]> = [];
  const counts: string[] = [];
  const fetch = createSiteFetch({
    projects: () => ({
      getPageById: async (_req, id) => (id === 42 ? project : hidden),
      patch: async (req, id) => {
        calls.push([req.method, id]);
        return html('<section>API fragment</section>');
      },
      delete: async (req, id) => {
        calls.push([req.method, id]);
        return new Response(null, { status: 204 });
      },
    }),
    askChatBundle: { code: 'void 0;', url: '/assets/ask-chat.example.js', etag: '"example"' },
    visitRecorder,
    trustCaddy,
    anonymousTraffic: { record: (path: string) => void counts.push(path) },
  });
  return { fetch, project, hidden, calls, counts };
}

function recorderFor(record: (input: VisitInput) => Promise<number>) {
  return new VisitRecorder({ record, setGeography: async () => {} });
}

test.each([false, true])('reads only the configured IP source for eligible visits (trustCaddy=%s)', async (trustCaddy) => {
  const addresses: Array<string | null> = [];
  const { fetch, project, counts } = fixture({ recordPage: (_, _page, ip) => void addresses.push(ip) }, trustCaddy);
  let peerReads = 0;
  let forwardedReads = 0;
  const server = {
    requestIP() {
      peerReads++;
      return { address: peer };
    },
  };
  function withForwardedIp(path: string) {
    const req = request(path, { headers: { 'X-Forwarded-For': '203.0.113.1' } });
    const get = req.headers.get.bind(req.headers);
    Object.defineProperty(req.headers, 'get', {
      value(name: string) {
        if (name.toLowerCase() === 'x-forwarded-for') forwardedReads++;
        return get(name);
      },
    });
    return req;
  }

  const resume = await fetch(withForwardedIp('/resume'), server);
  expect(resume.status).toBe(200);
  const document = await resume.text();
  expect(document).toContain('<!DOCTYPE html>');
  expect(document).not.toContain('/api/views');
  expect(await fetch(withForwardedIp('/projects/42'), server)).toBe(project);
  expect((await fetch(withForwardedIp('/projects/404'), server)).status).toBe(404);
  expect(peerReads).toBe(trustCaddy ? 0 : 2);
  expect(forwardedReads).toBe(trustCaddy ? 2 : 0);
  expect(addresses).toEqual(trustCaddy ? ['203.0.113.1', '203.0.113.1'] : [peer, peer]);
  expect(counts).toEqual(['/resume', '/projects/42']);
});

test('each eligible page produces one anonymous count and one detailed visit, excluding owners and bots', async () => {
  const previous = process.env.ADMIN_SECRET;
  const secret = 'synthetic-owner-secret';
  process.env.ADMIN_SECRET = secret;
  try {
    const raw: string[] = [];
    const { fetch, counts, project } = fixture(recorderFor(async (visit) => raw.push(visit.path)));
    let excludedPeerReads = 0;
    const excludedPeer = {
      requestIP: () => {
        excludedPeerReads++;
        return { address: peer };
      },
    };
    expect(await fetch(request('/projects/0042?ignored=value'), socket)).toBe(project);
    expect(
      (await fetch(request('/resume', { headers: { Cookie: `${SESSION_COOKIE}=${createSessionToken(secret)}` } }), excludedPeer)).status,
    ).toBe(200);
    expect((await fetch(request('/resume', { headers: { 'User-Agent': 'ExampleBot/1.0' } }), excludedPeer)).status).toBe(200);
    const staleBeacon = await fetch(
      request('/api/views', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify('/resume') }),
      socket,
    );
    expect(staleBeacon.status).toBe(404);
    expect(excludedPeerReads).toBe(0);
    await turn();
    expect(counts).toEqual(['/projects/42']);
    expect(raw).toEqual(['/projects/0042']);
  } finally {
    if (previous === undefined) delete process.env.ADMIN_SECRET;
    else process.env.ADMIN_SECRET = previous;
  }
});

test('preserves qualified Resume PDF counts without recording a detailed visit', async () => {
  const raw: string[] = [];
  const { fetch, counts } = fixture(recorderFor(async (visit) => raw.push(visit.path)));
  const pdf = '/public/Begench-Geldyev-Resume.pdf';
  const legacy = '/public/Begench%20Geldyev%28CV%29.pdf';
  const previous = process.env.ADMIN_SECRET;
  const secret = 'synthetic-owner-secret';
  process.env.ADMIN_SECRET = secret;
  try {
    const response = await fetch(request(pdf, { headers: { Cookie: `${SESSION_COOKIE}=${createSessionToken(secret)}` } }), socket);
    expect(response.status).toBe(200);
    const etag = response.headers.get('etag');
    expect(etag).not.toBeNull();
    expect((await fetch(request(pdf, { headers: { 'If-None-Match': etag ?? '' } }), socket)).status).toBe(304);
    const firstRange = await fetch(request(legacy, { headers: { Range: 'bytes=0-9' } }), socket);
    expect(firstRange.status).toBe(206);
    expect(firstRange.headers.get('content-range')).toStartWith('bytes 0-9/');
    expect(await firstRange.arrayBuffer()).toHaveProperty('byteLength', 10);
    expect((await fetch(request(pdf, { headers: { Range: 'bytes=10-19' } }), socket)).status).toBe(206);
    expect((await fetch(request(pdf, { method: 'HEAD' }), socket)).body).toBeNull();
    expect((await fetch(request(pdf, { headers: { 'Sec-Purpose': 'prefetch;prerender' } }), socket)).status).toBe(200);
    await fetch(request(pdf, { method: 'POST' }), socket);
    await fetch(request('/public//Begench-Geldyev-Resume.pdf'), socket);
    expect((await fetch(request('/public/missing.pdf'), socket)).status).toBe(404);
    await turn();
    expect(counts).toEqual(['/resume.pdf', '/resume.pdf', '/resume.pdf']);
    expect(raw).toEqual([]);
  } finally {
    if (previous === undefined) delete process.env.ADMIN_SECRET;
    else process.env.ADMIN_SECRET = previous;
  }
});

test('observes the untouched public SSR response once for a static page, revalidation and Project detail', async () => {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    const observed: Array<[Request, string, string | null]> = [];
    const { fetch, project, counts } = fixture({ recordPage: (req, page, ip) => void observed.push([req, page.path, ip]) });
    const req = request('/resume');
    const original = await fetch(req, socket);
    const etag = original.headers.get('etag');
    expect(original.status).toBe(200);
    expect(etag).not.toBeNull();
    expect(original.headers.get('cache-control')).toBe('no-cache');

    const revalidation = request('/resume', { headers: { 'If-None-Match': etag ?? '' } });
    const cached = await fetch(revalidation, socket);
    expect(cached.status).toBe(304);
    expect(cached.headers.get('etag')).toBe(etag);
    expect(cached.body).toBeNull();

    const detail = request('/projects/42');
    expect(await fetch(detail, socket)).toBe(project);
    expect(observed).toEqual([
      [req, '/resume', peer],
      [revalidation, '/resume', peer],
      [detail, '/projects/42', peer],
    ]);
    expect(counts).toEqual(['/resume', '/resume', '/projects/42']);
    expect(await original.text()).toContain('<!DOCTYPE html>');
    expect(await project.text()).toContain('<title>Project</title>');
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
});

test('redirects legacy Admin Metrics without exposing data or forwarding arbitrary query parameters', () => {
  for (const [method, query, location] of [
    ['GET', '?days=30&next=https://example.com', '/admin/visits?days=30'],
    ['HEAD', '?days=7', '/admin/visits'],
    ['GET', '?days=300', '/admin/visits'],
  ]) {
    const response = redirectLegacyMetrics(request(`/admin/metrics${query}`, { method }));
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(location);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-robots-tag')).toBe('noindex');
    expect(response.body).toBeNull();
  }
});

test('counts full static revalidation but not redirects, Admin, API HTML, assets, health checks, HEAD or missing Projects', async () => {
  const visits: string[] = [];
  const recorder = recorderFor(async (visit) => visits.push(visit.path));
  const { fetch, hidden, calls, counts } = fixture(recorder);
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    const redirect = await fetch(request('/cv?from=legacy'), socket);
    expect(redirect.status).toBe(308);
    expect(redirect.headers.get('location')).toBe('/resume?from=legacy');
    expect(redirect.body).toBeNull();
    for (const path of ['/admin', '/admin/visits', '/api/projects', '/api/version', '/health', '/unknown', '/logs']) {
      expect((await fetch(request(path), socket)).status).toBe(404);
    }
    expect(await fetch(request('/projects/404'), socket)).toBe(hidden);
    expect((await fetch(request('/resume', { method: 'HEAD' }), socket)).body).toBeNull();
    expect((await fetch(request('/public/Begench-Geldyev-Resume.pdf'), socket)).status).toBe(200);
    expect(await (await fetch(request('/assets/ask-chat.example.js'), socket)).text()).toBe('void 0;');
    const fragment = await fetch(request('/api/projects/42', { method: 'PATCH' }), socket);
    expect(fragment.headers.get('content-type')).toContain('text/html');
    expect(await fragment.text()).toBe('<section>API fragment</section>');
    expect((await fetch(request('/api/projects/42', { method: 'DELETE' }), socket)).status).toBe(204);
    expect(calls).toEqual([
      ['PATCH', 42],
      ['DELETE', 42],
    ]);
    const validators = await fetch(request('/resume'), socket);
    expect((await fetch(request('/resume', { headers: { 'If-None-Match': validators.headers.get('etag') ?? '' } }), socket)).status).toBe(
      304,
    );
    await turn();
    expect(visits).toEqual(['/resume', '/resume']);
    expect(counts).toEqual(['/resume.pdf', '/resume', '/resume']);
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
});

test('returns the original response before analytics starts, even if a writer hangs or throws', async () => {
  const hanging = Promise.withResolvers<number>();
  let started = 0;
  for (const record of [
    () => hanging.promise,
    () => {
      throw new Error('synthetic write failure');
    },
    () => Promise.reject(new Error('synthetic async write failure')),
  ]) {
    const recorder = recorderFor(() => {
      started++;
      return record();
    });
    const { fetch, project } = fixture(recorder);
    expect(await fetch(request('/projects/42'), socket)).toBe(project);
    expect(project.headers.get('x-example')).toBe('kept');
    expect(project.status).toBe(200);
    expect(started).toBe(0);
  }
  await turn();
  expect(started).toBe(3);
  hanging.resolve(1);
});

test('uses only the socket in direct mode and only a single X-Forwarded-For address in the Caddy topology', async () => {
  const addresses: Array<string | null> = [];
  const recorded = Promise.withResolvers<void>();
  const recorder = recorderFor(async (visit) => {
    const count = addresses.push(visit.ip);
    if (count === 10) recorded.resolve();
    return count;
  });
  const direct = fixture(recorder);
  const proxy = fixture(recorder, true);
  const spoofedHeaders = { 'X-Visitor-IP': '198.51.100.40', 'X-Forwarded-For': '203.0.113.1', Forwarded: 'for=203.0.113.2' };
  const noSocket = { requestIP: () => null };
  await direct.fetch(request('/projects/42', { headers: spoofedHeaders }), socket);
  await direct.fetch(request('/projects/42', { headers: spoofedHeaders }), noSocket);
  await direct.fetch(request('/projects/42', { headers: spoofedHeaders }), { requestIP: () => ({ address: 'unknown' }) });
  await proxy.fetch(request('/projects/42', { headers: spoofedHeaders }), socket);
  await proxy.fetch(request('/projects/42', { headers: { 'X-Forwarded-For': '2001:0DB8:0:0::42' } }), socket);
  for (const value of ['198.51.100.40, 198.51.100.41', 'bad', '[2001:db8::42]:443']) {
    await proxy.fetch(request('/projects/42', { headers: { ...spoofedHeaders, 'X-Forwarded-For': value } }), socket);
  }
  const repeated = new Headers(spoofedHeaders);
  repeated.append('X-Forwarded-For', '198.51.100.41');
  await proxy.fetch(request('/projects/42', { headers: repeated }), socket);
  await proxy.fetch(request('/projects/42', { headers: { 'X-Visitor-IP': '198.51.100.40', Forwarded: 'for=203.0.113.2' } }), socket);
  await recorded.promise;

  expect(addresses).toEqual([peer, null, null, '203.0.113.1', '2001:db8::42', null, null, null, null, null]);
});
