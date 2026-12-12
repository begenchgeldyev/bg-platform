import { expect, test } from 'bun:test';
import { createAnonymousTraffic } from './anonymous-traffic';

const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

test('anonymous writes are detached, bounded, and resume after saturation and write errors', async () => {
  const pending = Promise.withResolvers<void>();
  const drained = Promise.withResolvers<void>();
  const attempts: string[] = [];
  const traffic = createAnonymousTraffic({
    record(path) {
      attempts.push(path);
      if (attempts.length === 32) drained.resolve();
      if (path === '/projects/5') throw new Error('synthetic write failure');
      if (path === '/projects/6') return Promise.reject(new Error('synthetic async write failure'));
      return pending.promise;
    },
  });

  for (let id = 1; id <= 500; id++) traffic.record(`/projects/${id}`);
  expect(attempts).toEqual([]);
  await turn();
  expect(attempts).toEqual(['/projects/1', '/projects/2', '/projects/3', '/projects/4']);
  pending.resolve();
  await drained.promise;
  expect(attempts).toEqual(Array.from({ length: 32 }, (_, idx) => `/projects/${idx + 1}`));
  traffic.record('/resume.pdf');
  await turn();
  expect(attempts).toHaveLength(33);
  expect(attempts.at(-1)).toBe('/resume.pdf');
});
