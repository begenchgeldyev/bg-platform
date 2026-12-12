import { expect, test } from 'bun:test';
import type { VisitInput } from '@bg/core';
import { createSiteFetch } from './site-fetch';
import { VisitRecorder } from './visits/visit-recorder';

const peer = '192.0.2.42';
const socket = { requestIP: () => ({ address: peer }) };
const request = (path: string, init?: RequestInit) => new Request(`https://portfolio.example${path}`, init);
const html = (body: string) => new Response(body, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-Example': 'kept' } });
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

function fixture(visitRecorder?: Pick<VisitRecorder, 'observe'>, trustCaddy = false) {
  const project = html('<!doctype html><title>Project</title>');
  const hidden = new Response('Not Found', { status: 404 });
  const calls: Array<[string, number]> = [];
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
  });
  return { fetch, project, hidden, calls };
}

function recorderFor(record: (input: VisitInput) => Promise<number>) {
  return new VisitRecorder({ record, setGeography: async () => {} });
}

test.each([false, true])('serves pages without reading visitor IP when collection is paused (trustCaddy=%s)', async (trustCaddy) => {
  const { fetch, project } = fixture(undefined, trustCaddy);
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
    req.headers.get = (name) => {
      if (name.toLowerCase() === 'x-forwarded-for') forwardedReads++;
      return get(name);
    };
    return req;
  }

  const resume = await fetch(withForwardedIp('/resume'), server);
  expect(resume.status).toBe(200);
  expect(await resume.text()).toContain('<!DOCTYPE html>');
  expect(await fetch(withForwardedIp('/projects/42'), server)).toBe(project);
  expect(peerReads).toBe(0);
  expect(forwardedReads).toBe(0);
});

test('observes the untouched public SSR response once for a static page, revalidation and Project detail', async () => {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    const observed: Array<[Request, Response, string | null]> = [];
    const { fetch, project } = fixture({ observe: (...args) => void observed.push(args) });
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
      [req, original, peer],
      [revalidation, cached, peer],
      [detail, project, peer],
    ]);
    expect(observed[0]?.[1]).toBe(original);
    expect(observed[1]?.[1]).toBe(cached);
    expect(await original.text()).toContain('<!DOCTYPE html>');
    expect(await project.text()).toContain('<title>Project</title>');
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
});

test('counts full static revalidation but not redirects, Admin, API HTML, assets, health checks, HEAD or missing Projects', async () => {
  const visits: string[] = [];
  const recorder = recorderFor(async (visit) => visits.push(visit.path));
  const { fetch, hidden, calls } = fixture(recorder);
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
