import { expect, test } from 'bun:test';
import { filters, PantheonApi } from './api';

test('private scopes and query shapes are disjoint', async () => {
  const token = 'a'.repeat(32);
  let reads = 0;
  const api = new PantheonApi(
    {
      read: async () => {
        reads++;
        throw Error('offline');
      },
    },
    undefined,
    null,
    { analytics: token, 'terminal-events': 'b'.repeat(32), 'model-check': 'c'.repeat(32) },
  );
  const valid = { report: 'summary', from: '2026-01-01', to: '2026-01-01' };
  expect(filters(valid, Date.parse('2026-01-02'))).toBeTruthy();
  expect(filters({ ...valid, sql: 'select 1' })).toBeNull();
  const req = (key: string) =>
    new Request('https://site.test', {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(valid),
    });
  expect((await api.handle('analytics', req('b'.repeat(32)))).status).toBe(403);
  expect((await api.handle('model-check', req(token))).status).toBe(403);
  expect(reads).toBe(0);
});
