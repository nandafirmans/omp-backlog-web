import { expect, test } from 'bun:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Repo, Store } from '../../shared/contracts';
import type { TaskRequest } from '../../shared/task-request';
import { closeStore, createStore } from '../store';
import { eligible } from '../runtime/index';
import { handleTaskRequest, interruptTaskRequests, settleTaskRequests, submitTaskRequest, taskRequestSummaries } from './task-requests';

async function fixture(check: (store: Store, repo: Repo, restart: () => Store) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'backlog-intake-'));
  const repo: Repo = { id: 'repo', path: join(root, 'project'), mode: 'automatic', git: false, name: 'Fixture', lastStarted: 0 };
  const executable = join(root, 'fixture');
  const previous = process.env.PI_CODING_AGENT_DIR;
  let store = createStore(join(root, 'private'));
  try {
    process.env.PI_CODING_AGENT_DIR = join(root, 'isolated');
    await mkdir(process.env.PI_CODING_AGENT_DIR);
    await mkdir(repo.path);
    await writeFile(executable, `#!/bin/sh\nBUN_BE_BUN=1 exec "${process.execPath}" "${join(import.meta.dir, '../fixtures/drafting-child.ts')}" extraction-valid --fixture-log "${join(root, 'calls')}" "$@"\n`, { mode: 0o700 });
    store.setSettings({ ...store.settings(), executable, roots: [root] });
    store.save('repos', repo);
    await check(store, repo, () => {
      closeStore(store);
      store = createStore(join(root, 'private'));
      interruptTaskRequests(store);
      return store;
    });
  } finally {
    await settleTaskRequests(store);
    closeStore(store);
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = previous;
    await rm(root, { recursive: true, force: true });
  }
}

async function call(store: Store, repo: Repo, suffix: string, value?: object): Promise<TaskRequest> {
  const path = `api/repos/${repo.id}/task-requests${suffix}`;
  const req = new Request(`http://localhost/${path}`, value ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) } : {});
  const response = await handleTaskRequest(store, repo, req, path.split('/'));
  return response.json() as Promise<TaskRequest>;
}
const input = { key: 'request-one', prompt: 'V2 ordinary proof', intent: 'delegate' };

test('double submit and lost response reconcile one extraction, including after restart', () => fixture(async (store, repo, restart) => {
  const [a, b] = await Promise.all([call(store, repo, '', input), call(store, repo, '', input)]);
  expect(a.id).toBe(b.id);
  await settleTaskRequests(store);
  store = restart();
  const saved = await call(store, repo, '', input);
  expect(saved).toMatchObject({ state: 'published', tickets: ['T001'], tokens: 10, attempt: 1 });
  expect(await call(store, repo, `/${saved.id}`)).toEqual(saved);
  expect(await readFile(join(repo.path, '../calls'), 'utf8').then(log => log.match(/"event":"prompt"/g))).toHaveLength(1);
  expect(store.list('batchOperations').map(op => op.released)).toEqual([true]);
  expect(eligible(store, repo, store.get('tickets', 'repo/T001')!)).toBe(true);
  for (const change of [{ prompt: 'Different' }, { intent: 'prepare' }]) await expect(call(store, repo, '', { ...input, ...change })).rejects.toMatchObject({ status: 409 });
  await expect(call(store, { ...repo, id: 'another' }, `/${saved.id}`)).rejects.toMatchObject({ status: 404 });
  const other = { ...repo, id: 'another', path: join(repo.path, '../another') };
  await mkdir(other.path);
  store.save('repos', other);
  let starts = 0;
  const second = submitTaskRequest(store, other, input, () => { starts++; });
  expect(second.id).not.toBe(saved.id);
  await settleTaskRequests(store);
  expect(starts).toBe(1);
  expect(store.get('tickets', 'another/T001')?.creationHold).toBeFalsy();
  await expect(call(store, repo, '', { ...input, mode: 'automatic' })).rejects.toMatchObject({ status: 400 });
}));

test('paused and approved Prepare, stale Delegate and revoked delegation stay held after upgrade', () => fixture(async (store, repo) => {
  for (const mode of ['paused', 'approved', 'automatic'] as const) {
    store.save('repos', { ...repo, mode });
    submitTaskRequest(store, repo, { ...input, key: mode, intent: mode === 'automatic' ? 'delegate' : 'prepare' });
    store.save('repos', { ...repo, mode: 'paused' });
    store.save('repos', repo);
    await settleTaskRequests(store);
  }
  store.save('repos', { ...repo, mode: 'approved' });
  submitTaskRequest(store, repo, input);
  store.save('repos', repo);
  await settleTaskRequests(store);
  expect(store.list('tickets').map(t => [t.status, t.creationHold, eligible(store, repo, t)])).toEqual(Array(4).fill(['draft', true, false]));
}));

test('clarification pins context across restart, expires no journal and cannot restore permission', () => fixture(async (store, repo, restart) => {
  await writeFile(join(repo.path, 'rows.txt'), 'original rows');
  const { id } = await call(store, repo, '', { ...input, prompt: 'Clarify export @rows.txt' });
  await settleTaskRequests(store);
  expect(taskRequestSummaries(store)[0]).toMatchObject({ state: 'clarification', tokens: 10 });
  expect(taskRequestSummaries(store)[0]).not.toHaveProperty('context');
  expect(store.list('tickets')).toEqual([]);
  expect(store.list('batchOperations')).toEqual([]);
  await writeFile(join(repo.path, 'rows.txt'), 'different rows');
  store = restart();
  store.save('repos', { ...repo, mode: 'paused' });
  store.save('repos', repo);
  const answer = { attempt: 1, answer: 'Visible rows' };
  await call(store, repo, `/${id}/answer`, answer);
  await expect(call(store, repo, `/${id}/answer`, answer)).rejects.toMatchObject({ status: 409 });
  await settleTaskRequests(store);
  expect(await call(store, repo, `/${id}`)).toMatchObject({ state: 'published', tokens: 20, tickets: ['T001'] });
  expect(store.get('tickets', 'repo/T001')?.creationHold).toBe(true);
  const log = await readFile(join(repo.path, '../calls'), 'utf8');
  expect(log.match(/original rows/g)).toHaveLength(2);
  expect(log).not.toContain('different rows');
}));

test('two unanswered rounds stop without a batch or a hidden retry', () => fixture(async (store, repo) => {
  const { id } = await call(store, repo, '', { ...input, prompt: 'Clarify export' });
  for (const attempt of [1, 2]) {
    await settleTaskRequests(store);
    await call(store, repo, `/${id}/answer`, { attempt, answer: 'Not sure' });
  }
  await settleTaskRequests(store);
  expect(await call(store, repo, `/${id}`)).toMatchObject({ state: 'failed', needsDiscussion: true, tokens: 30 });
  await expect(call(store, repo, `/${id}/retry`, { attempt: 3 })).rejects.toMatchObject({ status: 409 });
  expect(store.list('tickets')).toEqual([]);
}));

test('restart marks inference interrupted; only explicit retry launches another attempt', () => fixture(async (store, repo, restart) => {
  const { id } = submitTaskRequest(store, repo, { ...input, prompt: 'V2 ordinary @missing.txt' });
  await settleTaskRequests(store);
  const failed = store.get('taskRequests', id)!;
  expect(failed.state).toBe('failed');
  await writeFile(join(repo.path, 'missing.txt'), 'now available');
  store.save('taskRequests', { ...failed, state: 'preparing' });
  store = restart();
  expect((await call(store, repo, `/${id}`)).error).toContain('interrupted');
  expect(store.list('tickets')).toEqual([]);
  await call(store, repo, `/${id}/retry`, { attempt: 1 });
  await settleTaskRequests(store);
  expect(await call(store, repo, `/${id}`)).toMatchObject({ attempt: 2, state: 'published', tickets: ['T001'] });
}));
