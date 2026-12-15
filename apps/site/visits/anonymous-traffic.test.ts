import { expect, test } from 'bun:test';
import { createAnonymousTraffic } from './anonymous-traffic';

const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

test('coalesces bursts by path and observation day, including hits during a write', async () => {
  let now = new Date('2026-12-31T23:59:59.999Z');
  const pending = Promise.withResolvers<void>();
  const writes: [string, number | undefined, string | undefined][] = [];
  const traffic = createAnonymousTraffic(
    {
      record(path, hits, day) {
        writes.push([path, hits, day]);
        return pending.promise;
      },
    },
    () => now,
  );

  for (let i = 0; i < 500; i++) traffic.record('/');
  await turn();
  expect(writes).toEqual([['/', 500, '2026-12-31']]);
  for (const path of ['/', '/projects', '/projects/42', '/resume.pdf']) {
    for (let i = 0; i < 125; i++) traffic.record(path);
  }
  now = new Date('2027-01-01T00:00:00Z');
  for (let i = 0; i < 200; i++) traffic.record('/resume.pdf');
  await turn();
  expect(writes).toHaveLength(4);
  pending.resolve();
  await turn();
  await turn();
  expect(writes).toEqual([
    ['/', 500, '2026-12-31'],
    ['/', 125, '2026-12-31'],
    ['/projects', 125, '2026-12-31'],
    ['/projects/42', 125, '2026-12-31'],
    ['/resume.pdf', 125, '2026-12-31'],
    ['/resume.pdf', 200, '2027-01-01'],
  ]);
});

test('anonymous writes bound distinct keys, keep accumulating pending hits and recover after errors', async () => {
  const pending = Promise.withResolvers<void>();
  const drained = Promise.withResolvers<void>();
  const attempts: string[] = [];
  let projectHits: number | undefined;
  const traffic = createAnonymousTraffic(
    {
      record(path, hits) {
        attempts.push(path);
        if (path === '/projects/500') projectHits = hits;
        if (attempts.length === 2048) drained.resolve();
        if (path === '/projects/5') throw new Error('synthetic write failure');
        if (path === '/projects/6') return Promise.reject(new Error('synthetic async write failure'));
        return pending.promise;
      },
    },
    () => new Date('2026-12-31'),
  );

  for (let id = 1; id <= 3000; id++) traffic.record(`/projects/${id}`);
  expect(attempts).toEqual([]);
  await turn();
  expect(attempts).toEqual(['/projects/1', '/projects/2', '/projects/3', '/projects/4']);
  for (let i = 0; i < 500; i++) traffic.record('/projects/500');
  pending.resolve();
  await drained.promise;
  expect(attempts).toEqual(Array.from({ length: 2048 }, (_, idx) => `/projects/${idx + 1}`));
  expect(projectHits).toBe(501);
  traffic.record('/projects/5');
  traffic.record('/projects/6');
  traffic.record('/projects/2049');
  await turn();
  expect(attempts.slice(2048)).toEqual(['/projects/5', '/projects/6', '/projects/2049']);
});

test('correlates failed or dropped anonymous counters with the time they were observed', async () => {
  const gaps: number[] = [];
  const now = new Date('2026-12-14T16:59:59Z');
  const fail = Promise.withResolvers<void>();
  const writer = createAnonymousTraffic({ record: async () => {} }, () => now, {
    day: () => '2026-12-14',
    record: (_p) => (_p === '/projects/0' ? fail.promise : new Promise<void>(() => {})),
    gap: (at) => gaps.push(at),
  });
  for (let i = 0; i < 2049; i++) writer.record(`/projects/${i}`);
  await turn();
  expect(gaps).toEqual([now.getTime()]);
  fail.reject(Error('offline'));
  await turn();
  expect(gaps).toEqual([now.getTime(), now.getTime()]);
});
