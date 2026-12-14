import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { Operations } from './operations';

test('durable event cursor wakes and probe reservations survive restart', async () => {
  const folder = mkdtempSync(`${tmpdir()}/ops-`);
  try {
    const path = `${folder}/ops.db`;
    let store = new Operations(path);
    const first = store.read(0);
    const pending = store.poll(0, first.generation, new AbortController().signal);
    store.record('visitor', 'empty');
    const result = await pending;
    expect(result.events).toHaveLength(1);
    expect(store.reserve(12)).toBe(true);
    store.close();
    store = new Operations(path);
    expect(store.reserve(12)).toBe(false);
    expect(store.read(0)).toEqual(result);
    store.close();
  } finally {
    rmSync(folder, { recursive: true });
  }
});
