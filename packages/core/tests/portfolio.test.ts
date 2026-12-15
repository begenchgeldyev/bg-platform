import { expect, test } from 'bun:test';
import { type Activity, activitySummary, tomskDay } from '../index';

const time = Date.parse('2026-12-13T16:59:00Z');
const event = (seconds: number, kind: Activity['kind'], data: Partial<Activity> = {}): Activity => ({
  id: String(seconds),
  at: time + seconds * 1000,
  profile: 'one',
  path: '/projects/1',
  kind,
  ...data,
});
test('Tomsk midnight, deduplication, period breaks and activity overlap', () => {
  expect(tomskDay(time + 60000)).toBe('2026-12-14');
  const rows = [
    event(0, 'view', { source: 'linkedin' }),
    event(1, 'view'),
    event(21, 'time', { ms: 20000, page: 'a' }),
    event(30, 'time', { ms: 20000, page: 'b' }),
    event(40, 'pdf'),
    event(1841, 'view'),
  ];
  const report = activitySummary(rows, time, time + 2000000);
  expect(report).toMatchObject({ visitors: 1, periods: 2, activeMs: 29000, measured: 1, downloads: [{ label: 'linkedin', count: 1 }] });
  expect(activitySummary(rows, time + 60000, time + 2000000)).toMatchObject({ visitors: 1, returning: 1 });
});

test('overlapping foreground measurements count once and split at Tomsk midnight', () => {
  const rows = [event(0, 'view'), event(58, 'time', { ms: 3000, page: 'short' }), event(70, 'time', { ms: 20000, page: 'long' })];
  expect(activitySummary(rows, time, time + 60000).activeMs).toBe(10000);
  expect(activitySummary(rows, time + 60000, time + 80000).activeMs).toBe(10000);
  expect(activitySummary(rows, time, time + 80000).activeMs).toBe(20000);
  expect(activitySummary([event(60, 'time', { ms: 5000 })], time + 60000, time + 80000).visitors).toBe(0);
});

test('overlap follows the most recently focused page and switches back when it ends', () => {
  const rows = [
    event(0, 'view'),
    event(30, 'time', { page: 'old', focus: time, ms: 30000 }),
    event(40, 'time', { path: '/resume', page: 'new', focus: time + 20000, ms: 20000 }),
  ];
  const result = activitySummary(rows, time, time + 60000);
  expect(result.activeMs).toBe(40000);
  expect(result.pages.map((p) => p.activeMs)).toEqual([20000, 20000]);
});
