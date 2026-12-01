import { expect, test } from 'bun:test';
import { coalesce } from './coalesce';

test('calls during a load share one follow-up load', async () => {
  let loads = 0;
  const releases: (() => void)[] = [];
  const refresh = coalesce(() => { loads++; return new Promise<void>(resolve => releases.push(resolve)); });
  const first = refresh();
  const second = refresh();
  const third = refresh();
  expect(second).toBe(third);
  expect(loads).toBe(1);
  releases[0]();
  await first;
  await Promise.resolve();
  expect(loads).toBe(2);
  releases[1]();
  await second;
  void refresh();
  expect(loads).toBe(3);
});

test('a failed load still runs the queued follow-up', async () => {
  let loads = 0;
  const refresh = coalesce(async () => { if (++loads === 1) throw new Error('offline'); });
  const first = refresh();
  const second = refresh();
  await expect(first).rejects.toThrow('offline');
  await second;
  expect(loads).toBe(2);
});
