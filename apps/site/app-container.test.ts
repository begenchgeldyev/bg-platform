import { expect, test } from 'bun:test';
import { Container, db, type VisitGeography, type VisitInput, VisitsRepository } from '@bg/core';
import { capture, registerVisitRecorder, visitsEnabled } from './app-container';
import { VisitRecorder } from './visits/visit-recorder';

test('the site enables profile capture only when the expanded collection is configured', () => {
  expect(Boolean(capture)).toBe(visitsEnabled);
});

class VisitStore extends VisitsRepository {
  readonly visits: VisitInput[] = [];
  readonly updates: { id: number; geography: VisitGeography }[] = [];
  readonly enriched = Promise.withResolvers<void>();

  override async record(visit: VisitInput): Promise<number> {
    this.visits.push(visit);
    return 42;
  }

  override async setGeography(id: number, geography: VisitGeography): Promise<void> {
    this.updates.push({ id, geography });
    this.enriched.resolve();
  }
}

function observeVisit(env: { VISITS_GEOIP_ENABLED?: string }) {
  const container = new Container();
  const store = new VisitStore(db);
  const requests: Request[] = [];
  container.registerValue(VisitsRepository, store);
  registerVisitRecorder(container, env, {
    fetch: async (url, init) => {
      requests.push(new Request(url, init));
      return Response.json({ countryName: 'Australia', cityName: 'Sydney' });
    },
  });
  container.resolve(VisitRecorder).observe(
    new Request('https://portfolio.example/projects?private=value', {
      headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://referrer.example/private' },
    }),
    new Response('<!doctype html>', { headers: { 'Content-Type': 'text/html' } }),
    '::ffff:1.1.1.1',
  );
  return { store, requests };
}

test.each([undefined, '', '0', 'true', '01', ' 1', '1 '])('records without GeoIP when VISITS_GEOIP_ENABLED is %j', async (enabled) => {
  const { store, requests } = observeVisit(enabled === undefined ? {} : { VISITS_GEOIP_ENABLED: enabled });
  await new Promise<void>((resolve) => setImmediate(resolve));

  expect(store.visits).toHaveLength(1);
  expect(store.visits[0].ip).toBe('1.1.1.1');
  expect(requests).toHaveLength(0);
  expect(store.updates).toHaveLength(0);
});

test('enriches the recorded visit through the injected provider when VISITS_GEOIP_ENABLED is exactly 1', async () => {
  const { store, requests } = observeVisit({ VISITS_GEOIP_ENABLED: '1' });
  await new Promise<void>((resolve) => setImmediate(resolve));

  expect(store.visits).toHaveLength(1);
  expect(requests).toHaveLength(1);
  expect(requests[0].url).toBe('https://free.freeipapi.com/api/v1/json/1.1.1.1');
  expect(requests[0].headers.has('user-agent')).toBe(false);
  expect(requests[0].headers.has('referer')).toBe(false);
  await store.enriched.promise;
  expect(store.updates).toEqual([{ id: 42, geography: { country: 'Australia', city: 'Sydney' } }]);
});
