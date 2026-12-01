import { expect, test } from 'bun:test';
import { runsApi, ticketsApi } from './api';
import type { RequestApi } from './http';

const recorder = (fail?: number) => {
  const calls: { path: string; method?: string; body?: unknown }[] = [];
  const api = (async (path: string, init?: RequestInit) => {
    calls.push({ path, method: init?.method, body: typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body });
    if (fail) throw Object.assign(new Error('failed'), { status: fail });
    return {};
  }) as RequestApi;
  return { api, calls };
};

test('ticket and run requests encode identifiers into the server routes', async () => {
  const { api, calls } = recorder();
  await ticketsApi.get(api, 'repo/1', 'T 1');
  await ticketsApi.action(api, 'repo/1', 'T 1', { action: 'approve', revision: 'r' });
  await ticketsApi.remove(api, 'repo', 'T1', ['T1']);
  await runsApi.control(api, 'run#1', 'pause');
  expect(calls).toEqual([
    { path: '/api/repos/repo%2F1/tickets/T%201', method: undefined, body: undefined },
    { path: '/api/tickets/repo%2F1/T%201/action', method: 'POST', body: { action: 'approve', revision: 'r' } },
    { path: '/api/repos/repo/tickets/T1', method: 'DELETE', body: { ids: ['T1'] } },
    { path: '/api/runs/run%231/control', method: 'POST', body: { action: 'pause' } },
  ]);
});

test('find reads a missing ticket as undefined and still throws other failures', async () => {
  expect(await ticketsApi.find(recorder(404).api, 'repo', 'T1')).toBeUndefined();
  await expect(ticketsApi.find(recorder(500).api, 'repo', 'T1')).rejects.toMatchObject({ status: 500 });
});
