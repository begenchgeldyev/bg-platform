import { expect, test } from 'bun:test';
import { startVisitMaintenance } from './visit-maintenance';

const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

function timer() {
  let callback = () => {};
  let interval = 0;
  let cancelled = false;
  return {
    schedule(tick: () => void, delay: number) {
      callback = tick;
      interval = delay;
      return () => {
        cancelled = true;
      };
    },
    get interval() {
      return interval;
    },
    get cancelled() {
      return cancelled;
    },
    tick: () => callback(),
  };
}

test('runs at boot, skips overlapping hourly ticks, and stops without scheduling a catch-up run', async () => {
  const clock = timer();
  const pending = Promise.withResolvers<void>();
  const runs: Date[] = [];
  let now = new Date('2026-01-01T04:05:06Z');
  const stop = startVisitMaintenance(
    {
      rollupAndPrune: (date) => {
        runs.push(date);
        return pending.promise;
      },
    },
    { now: () => now, schedule: clock.schedule },
  );

  await turn();
  expect(runs).toEqual([now]);
  expect(clock.interval).toBe(60 * 60 * 1000);
  now = new Date('2026-01-01T05:05:06Z');
  clock.tick();
  clock.tick();
  await turn();
  expect(runs).toHaveLength(1);

  pending.resolve();
  await turn();
  expect(runs).toHaveLength(1);
  clock.tick();
  await turn();
  expect(runs).toEqual([new Date('2026-01-01T04:05:06Z'), now]);

  stop();
  expect(clock.cancelled).toBe(true);
  clock.tick();
  await turn();
  expect(runs).toHaveLength(2);
});

test('a clock exception or rejected write cannot disable future maintenance', async () => {
  const clock = timer();
  const date = new Date('2026-01-01T04:05:06Z');
  const runs: Date[] = [];
  let clockReads = 0;
  const stop = startVisitMaintenance(
    {
      rollupAndPrune: async (now) => {
        runs.push(now);
        if (runs.length === 1) throw new Error('synthetic repository failure');
      },
    },
    {
      now: () => {
        if (++clockReads === 1) throw new Error('synthetic clock failure');
        return date;
      },
      schedule: clock.schedule,
    },
  );

  await turn();
  expect(runs).toEqual([]);
  clock.tick();
  await turn();
  expect(runs).toEqual([date]);
  clock.tick();
  await turn();
  expect(runs).toEqual([date, date]);
  stop();
});
