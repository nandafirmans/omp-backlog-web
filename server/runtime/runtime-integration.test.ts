import { expect, test } from 'bun:test';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { watch } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Repo, Run, Runtime, Settings, Store } from '../../shared/contracts';
import { createRuntime, inspectWorkspaceHandoff } from './index';
import { closeStore, createStore, database, subscribe } from '../store';
import { writeTicket } from '../tickets/tickets';
import { createApi } from '../http/api';
import { inspectWorkspaceIdentity } from '../workspace/workspace-identity';
import { applyTicketAction } from '../tickets/ticket-actions';

// These are process/protocol acceptance tests. The child verifies a disposable
// proof file; it does not exercise a real OMP installation, model, or credentials.
interface Event { event: string; pid: number; sessionId: string; command?: string; op?: string; resumed?: boolean; revision?: string; sessionFile?: string; level?: string; thinking?: string; tokenBudget?: number; message?: string; objective?: string }
interface Harness { root: string; store: Store; executable: string; runtime: Runtime | null }

// Real timers are intentional: detached children and fs.watch run outside the
// test clock. Poll persisted state with a deadline instead of guessing completion.
async function waitFor<T>(description: string, observe: () => T | undefined | false | Promise<T | undefined | false>, timeout = 10_000): Promise<T> {
  const deadline = performance.now() + timeout;
  while (performance.now() < deadline) {
    const value = await observe();
    if (value !== undefined && value !== false) return value;
    await Bun.sleep(20);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

async function events(repo: Repo): Promise<Event[]> {
  try { return (await readFile(join(repo.path, 'fixture-events.jsonl'), 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line) as Event); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
}

async function withHarness(run: (harness: Harness) => Promise<void>, settings: Partial<Settings> = {}) {
  const root = await mkdtemp(join(tmpdir(), 'omp-runtime-integration-'));
  const executable = join(root, 'protocol-child');
  await writeFile(executable, `#!${process.execPath}\nimport ${JSON.stringify(new URL('../fixtures/runtime-child.ts', import.meta.url).href)};\n`, { mode: 0o700 });
  const store = createStore(join(root, 'private'));
  store.setSettings({ ...store.settings(), roots: [root], executable, engineeringMode: 'pstack', ...settings });
  const harness: Harness = { root, store, executable, runtime: null };
  try { await run(harness); }
  finally {
    await harness.runtime?.close();
    closeStore(store);
    // Snapshot directories are deliberately immutable; unlock only this fixture.
    async function unlock(path: string) {
      await chmod(path, 0o700);
      for (const entry of await readdir(path, { withFileTypes: true })) if (entry.isDirectory()) await unlock(join(path, entry.name));
    }
    await unlock(root);
    await rm(root, { recursive: true, force: true });
  }
}

async function repository(harness: Harness, id: string, lastStarted = 0, scenario = 'hold'): Promise<Repo> {
  const path = join(harness.root, id);
  await mkdir(path);
  await writeFile(join(path, 'fixture.json'), JSON.stringify({ scenario, tokens: 7 }));
  const repo: Repo = { id, name: id, path, git: false, mode: 'automatic', lastStarted };
  harness.store.save('repos', repo);
  return repo;
}

async function ticket(harness: Harness, repo: Repo, id = 'T001') {
  const markdown = `---\nid: ${id}\ntitle: Disposable proof\ndepends_on: []\n---\n# Goal\nWrite a disposable proof file.\n# Acceptance criteria\n- proof.txt contains verified.\n# Verification\nRead proof.txt.\n`;
  const value = await writeTicket(harness.store, repo, markdown);
  harness.store.save('tickets', { ...value, status: 'ready', approvedRevision: value.revision });
  return value;
}

async function start(harness: Harness) {
  harness.runtime = await createRuntime(harness.store);
  await harness.runtime.reconcile();
}

async function running(harness: Harness, repoId?: string): Promise<Run> {
  return waitFor('a running child with its completion barrier', () => harness.store.list('runs').find(run => run.status === 'running' && run.dialog?.id === 'finish' && (!repoId || run.repoId === repoId)));
}

async function finish(harness: Harness, run: Run) {
  await harness.runtime!.answer(run.id, { id: 'finish', value: 'finish' });
  return waitFor('revision-bound evidence and observed child exit', () => {
    const current = harness.store.get('runs', run.id);
    return current?.status === 'needs_review' && current.pid === null ? current : undefined;
  });
}

test('Run Live persists sanitized structured tool snapshots, settlement and same-session history', async () => {
  await withHarness(async harness => {
    const repo = await repository(harness, 'transcript', 0, 'transcript');
    await ticket(harness, repo);
    await start(harness);
    const first = await running(harness);
    expect(first.conversation?.[0]?.kind).toBe('user');
    expect(first.conversation?.[0]?.text).toContain('Disposable proof');
    expect(first.conversation?.[0]?.text).not.toContain('The web scheduler');
    expect(first.conversation?.filter(entry => entry.kind === 'agent')).toHaveLength(2);
    const tool = first.conversation?.find(entry => entry.toolName === 'bash');
    expect(tool?.state).toBe('running');
    expect(tool?.input).toContain('read proof.txt');
    expect(tool?.output).toContain('Reading proof.txt');
    expect(tool?.output?.match(/Reading/g)).toHaveLength(1);
    expect(JSON.stringify(first.conversation)).not.toContain('fixture-secret');
    expect(JSON.stringify(first.conversation)).not.toContain('fixture-nested-secret');
    await harness.runtime!.control(first.id, 'pause');
    const paused = harness.store.get('runs', first.id)!;
    expect(paused.conversation?.some(entry => entry.state === 'running')).toBe(false);
    expect(paused.conversation?.find(entry => entry.id === tool?.id)?.text).toContain('Stopped before completion');
    const prior = structuredClone(paused.conversation!);
    await harness.runtime!.control(first.id, 'resume');
    const resumed = await running(harness);
    expect(resumed.conversation?.slice(0, prior.length)).toEqual(prior);
    expect(resumed.conversation?.filter(entry => entry.kind === 'agent')).toHaveLength(4);
    const completed = await finish(harness, resumed);
    expect(completed.conversation?.some(entry => entry.state === 'running')).toBe(false);
    const bash = completed.conversation?.filter(entry => entry.toolName === 'bash');
    expect(bash?.map(entry => entry.state)).toEqual(['error', 'complete']);
    expect(bash?.at(-1)?.output).toContain('Proof checked; exit 0');
    const receipt = completed.conversation?.find(entry => entry.toolName === 'backlog_evidence');
    expect(receipt?.input).toContain('base64 bytes omitted');
    expect(receipt?.input).not.toContain('dmVyaWZpZWQK');
    expect(receipt?.state).toBe('complete');
    const reloaded = createStore(harness.store.dataDir);
    try {
      expect(reloaded.get('runs', completed.id)?.conversation).toEqual(completed.conversation);
      expect(reloaded.get('runs', completed.id)?.transcript).toBe(completed.transcript);
    } finally { closeStore(reloaded); }
    const log = await readFile(join(harness.store.dataDir, 'runtime', completed.id, 'transcript.log'), 'utf8');
    expect(log).toContain('Checking the **proof**');
    expect(log).not.toContain('fixture-secret');
    expect(log).not.toContain('fixture-nested-secret');
  });
}, 15_000);

test('missing native router, adapter or task and disabled pstack fail before prompt, goal or proof mutation', async () => {
  for (const [scenario, error] of [['missing-router', 'poteto-mode'], ['missing-adapter', 'pstack-pi'], ['missing-task', 'native task tool unavailable'], ['disabled-plugin', 'missing native skill commands']] as const) {
    await withHarness(async harness => {
      const repo = await repository(harness, scenario, 0, scenario);
      await ticket(harness, repo);
      await start(harness);
      const failed = await waitFor('engineering preflight failure and child exit', () => harness.store.list('runs').find(run => run.status === 'failed' && run.pid === null));
      expect(failed.error).toContain('Required pstack engineering workflow unavailable');
      expect(failed.error).toContain(error);
      expect(failed.evidence).toEqual([]);
      expect(failed.verification ?? []).toEqual([]);
      const log = await events(repo);
      expect(log.filter(event => event.command === 'get_available_commands')).toHaveLength(1);
      expect(log.some(event => event.command === 'set_host_tools' || event.command === 'prompt' || event.command === 'goal' && ['create', 'resume'].includes(String(event.op)))).toBe(false);
      await expect(readFile(join(repo.path, 'proof.txt'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
      await harness.runtime!.reconcile();
      expect(harness.store.list('runs')).toHaveLength(1);
    });
  }
}, 20_000);

test('stale native router invocation metadata fails without goal creation or fallback proof mutation', async () => {
  await withHarness(async harness => {
    const repo = await repository(harness, 'missing-invocation', 0, 'missing-invocation');
    await ticket(harness, repo);
    await start(harness);
    const failed = await waitFor('native router invocation metadata rejection', () => harness.store.list('runs').find(run => run.status === 'failed' && run.pid === null));
    expect(failed.error).toContain('native poteto-mode skill-prompt record');
    const log = await events(repo);
    expect(log.filter(event => event.command === 'prompt').map(event => event.message?.startsWith('/skill:poteto-mode\n'))).toEqual([true]);
    expect(log.filter(event => event.command === 'get_messages')).toHaveLength(2);
    expect(log.some(event => event.command === 'goal' && ['create', 'resume'].includes(String(event.op)))).toBe(false);
    expect(failed.verification ?? []).toEqual([]);
    await expect(readFile(join(repo.path, 'proof.txt'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
  });
}, 15_000);

test('fresh native router initializes once; same-session resume rediscovers without routing or changing human completion', async () => {
  await withHarness(async harness => {
    const repo = await repository(harness, 'native-router');
    await ticket(harness, repo);
    await start(harness);
    const first = await running(harness);
    await harness.runtime!.control(first.id, 'pause');
    await harness.runtime!.control(first.id, 'resume');
    const resumed = await running(harness);
    expect(resumed.sessionId).toBe(first.sessionId);
    const complete = await finish(harness, resumed);
    expect(complete.status).toBe('needs_review');
    expect(harness.store.get('tickets', `${repo.id}/T001`)?.status).toBe('needs_review');
    expect(await readFile(join(repo.path, 'proof.txt'), 'utf8')).toBe('verified\n');
    const log = await events(repo);
    const prompts = log.filter(event => event.command === 'prompt');
    expect(prompts.map(event => event.message?.startsWith('/skill:poteto-mode\n'))).toEqual([true, false]);
    expect(log.filter(event => event.command === 'get_available_commands')).toHaveLength(2);
    expect(log.filter(event => event.command === 'get_messages')).toHaveLength(2);
    expect(log.filter(event => event.event === 'native-skill-record')).toHaveLength(1);
    const session = JSON.parse(await readFile(complete.sessionFile!, 'utf8'));
    expect(session.messages).toHaveLength(1);
    expect(session.messages[0]).toMatchObject({ role: 'custom', customType: 'skill-prompt', details: { name: 'poteto-mode', prompt: prompts[0]!.message!.trim(), lineCount: 1 } });
    expect(session.messages[0].details.path).toMatch(/^\/.*\/SKILL\.md$/);
    for (const prompt of prompts) {
      const processLog = log.filter(event => event.pid === prompt.pid);
      expect(processLog.findIndex(event => event.command === 'get_available_commands')).toBeLessThan(processLog.findIndex(event => event.command === 'set_host_tools'));
      if (prompt.pid !== first.pid) expect(processLog.some(event => event.command === 'get_messages')).toBe(false);
    }
    const goal = log.find(event => event.command === 'goal' && event.op === 'create');
    expect(goal?.objective).toContain(first.revision);
    expect(goal?.objective?.startsWith('/skill:')).toBe(false);
  });
}, 15_000);

test('standard directly implements with installed or missing pstack and ignores explicit router references across resume', async () => {
  for (const scenario of ['hold', 'disabled-plugin']) {
    await withHarness(async harness => {
      const repo = await repository(harness, `standard-${scenario}`, 0, scenario);
      const original = await ticket(harness, repo);
      const changed = await writeTicket(harness.store, repo, original.markdown.replace('Write disposable proof file.', 'Write disposable proof file. Reference /skill:poteto-mode and /skill:pstack-pi.'), original.revision);
      harness.store.save('tickets', { ...changed, status: 'ready', approvedRevision: changed.revision });
      await start(harness);
      const first = await running(harness);
      expect(first.configuration?.engineeringMode).toBe('standard');
      await harness.runtime!.control(first.id, 'pause');
      const paused = harness.store.get('runs', first.id)!;
      harness.store.setSettings({ ...harness.store.settings(), engineeringMode: 'pstack', tokenBudget: 999999 });
      await harness.runtime!.control(first.id, 'resume');
      const resumed = await running(harness);
      expect(resumed.configuration).toEqual(paused.configuration);
      expect(resumed.progress?.deadline).toBe(paused.progress?.deadline);
      const complete = await finish(harness, resumed);
      expect(complete.status).toBe('needs_review');
      expect(complete.sessionId).toBe(first.sessionId);
      expect(await readFile(join(repo.path, 'proof.txt'), 'utf8')).toBe('verified\n');
      const log = await events(repo);
      expect(log.some(event => ['get_available_commands', 'get_messages'].includes(String(event.command)) || event.event === 'native-skill-record')).toBe(false);
      expect(log.filter(event => event.command === 'prompt').every(event => !event.message?.startsWith('/skill:'))).toBe(true);
      expect(log.filter(event => event.command === 'goal' && event.op === 'create')).toHaveLength(1);
    }, { engineeringMode: 'standard' });
  }
}, 25000);

test('legacy session without mode resumes pstack despite a new standard global default', async () => {
  await withHarness(async harness => {
    const repo = await repository(harness, 'legacy-mode');
    await ticket(harness, repo);
    await start(harness);
    const first = await running(harness);
    await harness.runtime!.control(first.id, 'pause');
    const paused = harness.store.get('runs', first.id)!;
    delete paused.configuration!.engineeringMode;
    harness.store.save('runs', paused);
    harness.store.setSettings({ ...harness.store.settings(), engineeringMode: 'standard' });
    await harness.runtime!.control(first.id, 'resume');
    const resumed = await running(harness);
    expect(resumed.sessionId).toBe(first.sessionId);
    await finish(harness, resumed);
    expect((await events(repo)).filter(event => event.command === 'get_available_commands')).toHaveLength(2);
  });
}, 15000);

test('resume rechecks disabled pstack before admitting continuation or mutating the proof', async () => {
  await withHarness(async harness => {
    const repo = await repository(harness, 'disabled-on-resume');
    await ticket(harness, repo);
    await start(harness);
    const first = await running(harness);
    await harness.runtime!.control(first.id, 'pause');
    await writeFile(join(repo.path, 'fixture.json'), JSON.stringify({ scenario: 'disabled-plugin' }));
    await harness.runtime!.control(first.id, 'resume');
    const failed = await waitFor('resumed engineering preflight failure', () => {
      const current = harness.store.get('runs', first.id);
      return current?.status === 'failed' && current.pid === null ? current : undefined;
    });
    expect(failed.sessionId).toBe(first.sessionId);
    expect(failed.error).toContain('Required pstack engineering workflow unavailable');
    const log = await events(repo);
    expect(log.filter(event => event.command === 'get_available_commands')).toHaveLength(2);
    const resumed = log.find(event => event.event === 'spawn' && event.resumed);
    expect(resumed).toBeDefined();
    expect(log.filter(event => event.pid === resumed!.pid).some(event => event.command === 'set_host_tools' || event.command === 'prompt' || event.command === 'goal' && ['create', 'resume'].includes(String(event.op)))).toBe(false);
    expect(failed.verification ?? []).toEqual([]);
    await expect(readFile(join(repo.path, 'proof.txt'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
  });
}, 15_000);

test('fresh execution applies exact thinking before prompting and resume preserves session thinking', async () => {
  await withHarness(async harness => {
    const repo = await repository(harness, 'thinking');
    await ticket(harness, repo);
    await start(harness);
    const first = await running(harness);
    const log = await events(repo);
    expect(log.find(event => event.event === 'prompt-admitted')?.thinking).toBe('high');
    expect(log.findIndex(event => event.command === 'set_thinking_level' && event.level === 'high')).toBeLessThan(log.findIndex(event => event.command === 'prompt'));
    await harness.runtime!.control(first.id, 'pause');
    harness.store.setSettings({ ...harness.store.settings(), thinking: 'off', model: 'other/model' });
    await harness.runtime!.control(first.id, 'resume');
    const resumed = await running(harness);
    const resumedEvents = (await events(repo)).filter(event => event.pid === resumed.pid);
    expect(resumedEvents.some(event => event.command === 'set_thinking_level' || event.command === 'get_available_thinking_levels')).toBe(false);
    expect(resumedEvents.find(event => event.event === 'prompt-admitted')?.thinking).toBe('high');
    await finish(harness, resumed);
  }, { thinking: 'high' });
}, 15000);

test('absent and empty thinking retain the OMP default without override RPC', async () => {
  for (const settings of [{}, { thinking: '' }]) {
    await withHarness(async harness => {
      const repo = await repository(harness, 'default-thinking');
      await ticket(harness, repo);
      await start(harness);
      const run = await running(harness);
      const log = await events(repo);
      expect(log.some(event => event.command === 'set_thinking_level' || event.command === 'get_available_thinking_levels')).toBe(false);
      expect(log.find(event => event.event === 'prompt-admitted')?.thinking).toBe('medium');
      await finish(harness, run);
    }, settings);
  }
}, 15000);

test('unsupported or silently clamped thinking fails before prompting or starting a goal', async () => {
  for (const [thinking, scenario, error] of [['xhigh', 'hold', 'not supported'], ['high', 'clamp-thinking', 'exact configured thinking']] as const) {
    await withHarness(async harness => {
      const repo = await repository(harness, 'unsupported-thinking', 0, scenario);
      await ticket(harness, repo);
      await start(harness);
      const failed = await waitFor('thinking rejection and observed child exit', () => harness.store.list('runs').find(run => run.status === 'failed' && run.pid === null));
      expect(failed.error).toContain(error);
      const log = await events(repo);
      expect(log.some(event => event.command === 'prompt' || (event.command === 'goal' && ['create', 'resume'].includes(String(event.op))))).toBe(false);
      if (thinking === 'xhigh') expect(log.some(event => event.command === 'set_thinking_level')).toBe(false);
    }, { thinking });
  }
}, 15000);

test('actual child transport enforces the global slot and rotates fairly between repositories', async () => {
  await withHarness(async harness => {
    const first = await repository(harness, 'a', 0);
    const second = await repository(harness, 'b', 100);
    await ticket(harness, first, 'T001');
    await ticket(harness, first, 'T002');
    await ticket(harness, second, 'T001');
    await start(harness);
    const one = await running(harness, first.id);
    await Promise.all(Array.from({ length: 12 }, () => harness.runtime!.reconcile()));
    expect(harness.store.list('runs')).toHaveLength(1);
    expect((await events(second)).filter(event => event.event === 'spawn')).toHaveLength(0);
    await finish(harness, one);
    const two = await running(harness, second.id);
    expect(harness.store.list('runs')).toHaveLength(2);
    expect(two.started).toBeGreaterThanOrEqual(harness.store.get('runs', one.id)!.finished!);
    await finish(harness, two);
    const three = await running(harness, first.id);
    expect(three.ticketId).toBe('T002');
    expect(harness.store.list('runs').filter(run => run.pid !== null)).toHaveLength(1);
    await finish(harness, three);
    expect(harness.store.list('runs').every(run => run.status === 'needs_review' && run.pid === null)).toBe(true);
    expect(harness.store.list('tickets').every(value => value.status === 'needs_review')).toBe(true);
  });
}, 20_000);

test('capacity two overlaps independent children, skips a busy repository, and reuses only an observed stopped slot', async () => {
  await withHarness(async harness => {
    const first = await repository(harness, 'a');
    const second = await repository(harness, 'b');
    const third = await repository(harness, 'c');
    await ticket(harness, first);
    await ticket(harness, first, 'T002');
    await ticket(harness, second);
    await ticket(harness, third);
    await start(harness);
    const [one, two] = await Promise.all([running(harness, first.id), running(harness, second.id)]);
    expect(one.pid).not.toBe(two.pid);
    expect(one.sessionId).not.toBe(two.sessionId);
    expect(one.workspace).toBeDefined();
    expect(two.workspace).toBeDefined();
    for (const run of [one, two]) expect(await readFile(`/proc/${run.pid}/stat`, 'utf8')).toContain(String(run.pid));
    await Promise.all(Array.from({ length: 16 }, () => { harness.runtime!.wake(); return harness.runtime!.reconcile(); }));
    expect(harness.store.list('runs')).toHaveLength(2);
    expect((await events(first)).filter(event => event.event === 'spawn')).toHaveLength(1);
    expect(await events(third)).toEqual([]);
    const completed = await finish(harness, one);
    const three = await running(harness, third.id);
    expect(three.started).toBeGreaterThanOrEqual(completed.finished!);
    expect(harness.store.get('runs', two.id)).toMatchObject({ status: 'running', pid: two.pid, dialog: { id: 'finish' } });
    await finish(harness, two);
    const sameRepo = await running(harness, first.id);
    expect(sameRepo.ticketId).toBe('T002');
    expect(sameRepo.started).toBeGreaterThanOrEqual(completed.finished!);
    expect(harness.store.list('runs').filter(run => run.pid !== null)).toHaveLength(2);
    await Promise.all([finish(harness, sameRepo), finish(harness, three)]);
    expect(harness.store.list('runs').every(run => run.status === 'needs_review' && run.pid === null)).toBe(true);
  }, { maxConcurrentTickets: 2 });
}, 20_000);

test('capacity four bounds duplicate reconciliation and close stops every owned child without replay', async () => {
  await withHarness(async harness => {
    const repos: Repo[] = [];
    for (const id of ['a', 'b', 'c', 'd', 'e']) {
      const repo = await repository(harness, id);
      await ticket(harness, repo);
      repos.push(repo);
    }
    await start(harness);
    const owners = await Promise.all(repos.slice(0, 4).map(repo => running(harness, repo.id)));
    expect(new Set(owners.map(run => run.pid)).size).toBe(4);
    await Promise.all(Array.from({ length: 20 }, () => harness.runtime!.reconcile()));
    expect(harness.store.list('runs')).toHaveLength(4);
    expect(await events(repos[4]!)).toEqual([]);
    await harness.runtime!.close();
    for (const run of owners) {
      expect(harness.store.get('runs', run.id)).toMatchObject({ status: 'interrupted', pid: null });
      expect((await events(repos.find(repo => repo.id === run.repoId)!)).some(event => event.event === 'exit')).toBe(true);
      await expect(readFile(`/proc/${run.pid}/stat`, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
    }
    await harness.runtime!.reconcile();
    expect(harness.store.list('runs')).toHaveLength(4);
    expect(await events(repos[4]!)).toEqual([]);
  }, { maxConcurrentTickets: 4 });
}, 20_000);

test('per-run pause, raced resume and cancel preserve the other live session and release no paused slot', async () => {
  await withHarness(async harness => {
    const first = await repository(harness, 'a');
    const second = await repository(harness, 'b');
    const third = await repository(harness, 'c');
    for (const repo of [first, second, third]) await ticket(harness, repo);
    await start(harness);
    const [one, two] = await Promise.all([running(harness, first.id), running(harness, second.id)]);
    await writeFile(join(first.path, 'partial.txt'), 'preserve partial operator work\n');
    await harness.runtime!.control(one.id, 'pause');
    await harness.runtime!.reconcile();
    expect(harness.store.list('runs')).toHaveLength(2);
    expect(await events(third)).toEqual([]);
    expect(harness.store.get('runs', two.id)).toMatchObject({ status: 'running', pid: two.pid, dialog: { id: 'finish' } });
    const controls = await Promise.allSettled(Array.from({ length: 8 }, () => harness.runtime!.control(one.id, 'resume')));
    expect(controls.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const resumed = await running(harness, first.id);
    expect(resumed.id).toBe(one.id);
    expect(resumed.sessionId).toBe(one.sessionId);
    expect((await events(first)).filter(event => event.event === 'spawn')).toHaveLength(2);
    expect((await events(first)).filter(event => event.command === 'goal' && event.op === 'resume')).toHaveLength(1);
    await harness.runtime!.control(one.id, 'pause');
    await harness.runtime!.control(one.id, 'cancel');
    expect(harness.store.get('runs', one.id)).toMatchObject({ status: 'interrupted', pid: null, dialog: null });
    expect(harness.store.get('runs', one.id)?.error).toContain('Operator canceled');
    expect(await readFile(join(first.path, 'partial.txt'), 'utf8')).toBe('preserve partial operator work\n');
    const three = await running(harness, third.id);
    expect(harness.store.get('runs', two.id)?.pid).toBe(two.pid);
    await harness.runtime!.control(two.id, 'cancel');
    expect(harness.store.get('runs', two.id)).toMatchObject({ status: 'interrupted', pid: null });
    expect(harness.store.get('runs', two.id)?.error).toContain('no rollback, retry or replay');
    expect((await events(second)).some(event => event.event === 'exit')).toBe(true);
    expect((await events(second)).some(event => event.op === 'complete')).toBe(false);
    await finish(harness, three);
    await harness.runtime!.reconcile();
    expect(harness.store.list('runs')).toHaveLength(3);
  }, { maxConcurrentTickets: 2 });
}, 20_000);

test('a provider failure releases only its own slot while another repository keeps its dialog and evidence authority', async () => {
  await withHarness(async harness => {
    const failedRepo = await repository(harness, 'a', 0, 'provider-failure');
    const heldRepo = await repository(harness, 'b');
    const waitingRepo = await repository(harness, 'c');
    for (const repo of [failedRepo, heldRepo, waitingRepo]) await ticket(harness, repo);
    await start(harness);
    const held = await running(harness, heldRepo.id);
    const failed = await waitFor('independent failed child exit', () => harness.store.list('runs').find(run => run.repoId === failedRepo.id && run.status === 'failed' && run.pid === null));
    const next = await running(harness, waitingRepo.id);
    expect(next.started).toBeGreaterThanOrEqual(failed.finished!);
    expect(harness.store.get('runs', held.id)).toMatchObject({ status: 'running', pid: held.pid, dialog: { id: 'finish' } });
    const [heldResult, nextResult] = await Promise.all([finish(harness, held), finish(harness, next)]);
    expect(heldResult.verification).toHaveLength(1);
    expect(nextResult.verification).toHaveLength(1);
    expect(heldResult.verification![0]!.runId).toBe(held.id);
    expect(nextResult.verification![0]!.runId).toBe(next.id);
    expect(harness.store.get('runs', failed.id)?.evidence).toEqual([]);
  }, { maxConcurrentTickets: 2 });
}, 20_000);

test('capacity reduction retains paused owners and global pause prevents replacement without stopping existing work', async () => {
  await withHarness(async harness => {
    const first = await repository(harness, 'a');
    const second = await repository(harness, 'b');
    const third = await repository(harness, 'c');
    for (const repo of [first, second, third]) await ticket(harness, repo);
    await start(harness);
    const [one, two] = await Promise.all([running(harness, first.id), running(harness, second.id)]);
    harness.store.setSettings({ ...harness.store.settings(), maxConcurrentTickets: 1 });
    await harness.runtime!.control(one.id, 'pause');
    await harness.runtime!.control(one.id, 'resume');
    const resumed = await running(harness, first.id);
    expect(resumed.sessionId).toBe(one.sessionId);
    await harness.runtime!.control(one.id, 'cancel');
    await harness.runtime!.reconcile();
    expect(await events(third)).toEqual([]);
    expect(harness.store.get('runs', two.id)?.status).toBe('running');
    harness.store.setSettings({ ...harness.store.settings(), paused: true });
    await finish(harness, two);
    await harness.runtime!.reconcile();
    expect(await events(third)).toEqual([]);
    harness.store.save('repos', { ...third, mode: 'paused' });
    harness.store.setSettings({ ...harness.store.settings(), paused: false });
    await harness.runtime!.reconcile();
    expect(await events(third)).toEqual([]);
    const selected = harness.store.get('tickets', `${third.id}/T001`)!;
    harness.store.save('repos', { ...third, mode: 'approved' });
    harness.store.save('tickets', { ...selected, approvedRevision: null });
    await harness.runtime!.reconcile();
    expect(await events(third)).toEqual([]);
    harness.store.save('tickets', { ...selected, approvedRevision: selected.revision });
    await harness.runtime!.reconcile();
    await finish(harness, await running(harness, third.id));
  }, { maxConcurrentTickets: 2 });
}, 20_000);

test('parallel admission still waits for accepted Done dependencies rather than another repository or Needs review', async () => {
  await withHarness(async harness => {
    const first = await repository(harness, 'a');
    const other = await repository(harness, 'b');
    await ticket(harness, first);
    const dependent = await ticket(harness, first, 'T002');
    const updated = await writeTicket(harness.store, first, dependent.markdown.replace('depends_on: []', 'depends_on: [T001]'), dependent.revision, dependent.id);
    harness.store.save('tickets', { ...updated, status: 'ready', approvedRevision: updated.revision });
    await ticket(harness, other);
    await start(harness);
    const [one, two] = await Promise.all([running(harness, first.id), running(harness, other.id)]);
    await finish(harness, one);
    await harness.runtime!.reconcile();
    expect(harness.store.list('runs').filter(run => run.repoId === first.id)).toHaveLength(1);
    const predecessor = harness.store.get('tickets', `${first.id}/T001`)!;
    harness.store.save('tickets', { ...predecessor, status: 'done' });
    await harness.runtime!.reconcile();
    const next = await running(harness, first.id);
    expect(next.ticketId).toBe('T002');
    expect(harness.store.get('runs', two.id)?.pid).toBe(two.pid);
    await Promise.all([finish(harness, next), finish(harness, two)]);
  }, { maxConcurrentTickets: 2 });
}, 20_000);

test('close during a blocked resume snapshot read prevents attaching a replacement child', async () => {
  await withHarness(async harness => {
    const repo = await repository(harness, 'resume-close');
    const selected = await ticket(harness, repo);
    await start(harness);
    const run = await running(harness, repo.id);
    await harness.runtime!.control(run.id, 'pause');
    const path = join(harness.store.dataDir, 'runtime', run.id, 'ticket.json');
    await rename(path, path + '.saved');
    const fifo = Bun.spawn(['mkfifo', path], { stdout: 'ignore', stderr: 'ignore' });
    expect(await fifo.exited).toBe(0);
    const resumed = harness.runtime!.control(run.id, 'resume');
    const outcome = resumed.then(() => null, error => error as Error);
    await expect(harness.runtime!.control(run.id, 'resume')).rejects.toThrow('Another control');
    const closed = harness.runtime!.close();
    await writeFile(path, JSON.stringify(selected));
    expect(await outcome).toBeInstanceOf(Error);
    await closed;
    expect(harness.store.get('runs', run.id)).toMatchObject({ status: 'paused', pid: null });
    expect((await events(repo)).filter(event => event.event === 'spawn')).toHaveLength(1);
    expect((await events(repo)).some(event => event.command === 'goal' && event.op === 'resume')).toBe(false);
  });
}, 15_000);

for (const limit of ['time', 'tokens'] as const) {
  test(`one repository exhausting its ${limit} budget cannot stop or overwrite another run`, async () => {
    await withHarness(async harness => {
      const limited = await repository(harness, 'a', 0, limit === 'tokens' ? 'tokens' : 'hold');
      const independent = await repository(harness, 'b');
      const selected = await ticket(harness, limited);
      harness.store.save('tickets', { ...selected, execution: { engineeringMode: 'standard', tokenBudget: limit === 'tokens' ? 7 : null } });
      const independentTicket = await ticket(harness, independent);
      harness.store.save('tickets', { ...independentTicket, execution: { tokenBudget: null } });
      await start(harness);
      const one = await running(harness, limited.id);
      harness.store.setSettings({ ...harness.store.settings(), maxConcurrentTickets: 2, timeLimitMinutes: 0.3 });
      await harness.runtime!.reconcile();
      const two = await running(harness, independent.id);
      const failed = await waitFor('only the exhausted owner stops', () => {
        const current = harness.store.get('runs', one.id);
        return current?.status === 'failed' && current.pid === null ? current : undefined;
      });
      expect(failed.error).toContain(`Execution ${limit === 'tokens' ? 'token' : 'time'} budget exhausted`);
      expect(failed.configuration?.engineeringMode).toBe('standard');
      expect(two.configuration?.engineeringMode).toBe('pstack');
      if (limit === 'tokens') expect(failed.progress?.tokens?.total).toBe(7);
      await harness.runtime!.reconcile();
      expect(harness.store.list('runs').filter(run => run.repoId === limited.id)).toHaveLength(1);
      expect(harness.store.get('runs', two.id)).toMatchObject({ status: 'running', pid: two.pid, sessionId: two.sessionId, dialog: { id: 'finish' } });
      expect(two.progress?.tokenBudget).toBeNull();
      if (limit === 'time') expect(two.progress!.deadline).toBeGreaterThan(one.progress!.deadline);
      await finish(harness, two);
      expect(harness.store.get('runs', one.id)?.evidence).toEqual([]);
    }, { maxConcurrentTickets: 1, timeLimitMinutes: limit === 'time' ? 0.05 : 0.3 });
  }, 15_000);
}

test('legacy paused identities and missing repository owners fail closed until explicit cancellation reconciles them', async () => {
  await withHarness(async harness => {
    const legacyRepo = await repository(harness, 'a');
    const waitingRepo = await repository(harness, 'b');
    const selected = await ticket(harness, legacyRepo);
    await ticket(harness, waitingRepo);
    const legacy: Run = { id: 'legacy-paused', repoId: legacyRepo.id, ticketId: selected.id, revision: selected.revision, status: 'paused', started: Date.now(), finished: null, pid: null, sessionId: null, sessionFile: null, snapshot: '', transcript: '', evidence: [], blocker: null, changedFiles: '', dialog: null, error: null };
    harness.store.save('runs', legacy);
    harness.store.save('tickets', { ...selected, runId: legacy.id, status: 'paused' });
    const orphan: Run = { ...legacy, id: 'missing-repository', repoId: 'removed-registration', workspace: await inspectWorkspaceIdentity(legacyRepo) };
    harness.store.save('runs', orphan);
    await start(harness);
    await Bun.sleep(1_100);
    await harness.runtime!.reconcile();
    expect(await events(waitingRepo)).toEqual([]);
    await harness.runtime!.control(legacy.id, 'cancel');
    await harness.runtime!.reconcile();
    expect(await events(waitingRepo)).toEqual([]);
    await harness.runtime!.control(orphan.id, 'cancel');
    await harness.runtime!.reconcile();
    await finish(harness, await running(harness, waitingRepo.id));
    expect(harness.store.get('runs', legacy.id)?.error).toContain('Operator canceled');
    expect(harness.store.get('runs', orphan.id)?.status).toBe('interrupted');
  }, { maxConcurrentTickets: 4 });
}, 15_000);

test('restart independently stops every proven survivor but never signals unknown ownership or releases its claim early', async () => {
  await withHarness(async harness => {
    const children: { child: ChildProcess; exited: Promise<unknown[]>; run: Run; repo: Repo }[] = [];
    try {
      for (const [index, id] of ['a', 'b', 'unknown'].entries()) {
        const repo = await repository(harness, id);
        const selected = await ticket(harness, repo);
        const runId = `survivor-${id}`;
        const directory = join(harness.store.dataDir, 'runtime', runId);
        await mkdir(directory, { recursive: true });
        await writeFile(join(directory, 'ticket.json'), JSON.stringify(selected));
        await writeFile(join(directory, 'config.yml'), '');
        const child = spawn(harness.executable, ['--config', join(directory, 'config.yml'), '--session-dir', join(directory, 'sessions')], { cwd: repo.path, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
        const exited = once(child, 'close');
        child.stdout!.resume(); child.stderr!.resume();
        const run: Run = { id: runId, repoId: repo.id, ticketId: selected.id, revision: selected.revision, status: 'running', started: Date.now(), finished: null, pid: child.pid!, sessionId: null, sessionFile: null, snapshot: '', transcript: '', evidence: [], blocker: null, changedFiles: '', dialog: null, error: null };
        children.push({ child, exited, run, repo });
        await waitFor('surviving child startup', async () => (await events(repo)).find(event => event.event === 'spawn'));
        const stat = await readFile(`/proc/${child.pid}/stat`, 'utf8');
        const startTime = stat.slice(stat.lastIndexOf(')') + 2).trim().split(/\s+/)[19];
        await writeFile(join(directory, 'identity.json'), JSON.stringify({ pid: child.pid, start: index === 2 ? '0' : startTime, boot: (await readFile('/proc/sys/kernel/random/boot_id', 'utf8')).trim() }));
        if (index !== 2) run.workspace = await inspectWorkspaceIdentity(repo);
        harness.store.save('runs', run);
        harness.store.save('tickets', { ...selected, status: 'running', runId });
      }
      const waiting = await repository(harness, 'waiting');
      await ticket(harness, waiting);
      await start(harness);
      for (const owned of children.slice(0, 2)) expect((await owned.exited)[1]).toBe('SIGTERM');
      await harness.runtime!.reconcile();
      for (const owned of children.slice(0, 2)) expect(harness.store.get('runs', owned.run.id)).toMatchObject({ status: 'interrupted', pid: null });
      const unknown = children[2]!;
      expect(unknown.child.exitCode).toBeNull();
      expect(unknown.child.signalCode).toBeNull();
      expect(harness.store.get('runs', unknown.run.id)).toMatchObject({ status: 'stopping', pid: unknown.run.pid });
      expect(harness.store.get('runs', unknown.run.id)?.error).toContain('Uncertain surviving process-group identity');
      await Bun.sleep(1_100);
      await harness.runtime!.reconcile();
      expect(await events(waiting)).toEqual([]);
      for (const survivor of children) expect((await events(survivor.repo)).filter(event => event.event === 'command')).toHaveLength(0);
      unknown.child.kill('SIGTERM');
      await unknown.exited;
      await harness.runtime!.reconcile();
      expect(harness.store.get('runs', unknown.run.id)).toMatchObject({ status: 'interrupted', pid: null });
      await finish(harness, await running(harness, waiting.id));
      expect(harness.store.list('runs')).toHaveLength(4);
      for (const survivor of children) expect((await events(survivor.repo)).filter(event => event.event === 'spawn')).toHaveLength(1);
    } finally {
      for (const owned of children) {
        if (owned.child.exitCode === null && owned.child.signalCode === null) owned.child.kill('SIGKILL');
        await owned.exited;
      }
    }
  }, { maxConcurrentTickets: 4 });
}, 20_000);

test('operator reconciliation gates one Git project without consuming tickets; clean recheck never changes files or approval', async () => {
  await withHarness(async harness => {
    const repo = await repository(harness, 'git-handoff');
    const init = Bun.spawn(['git', 'init', '--quiet', repo.path], { stdout: 'ignore', stderr: 'ignore' });
    expect(await init.exited).toBe(0);
    // No commits/reset/stash, even in fixture. Preserve operator files by moving to owned archive.
    await writeFile(join(repo.path, '.git/info/exclude'), 'fixture.json\nfixture-events.jsonl\n');
    repo.git = true; harness.store.save('repos', repo);
    const first = await ticket(harness, repo);
    await ticket(harness, repo, 'T002');
    await writeFile(join(repo.path, 'operator.txt'), 'unrelated operator work\n');
    await start(harness);
    const gate = await waitFor('project-level dirty-workspace gate', () => harness.store.get('repos', repo.id)?.handoff);
    expect(gate.files).toContain('operator.txt');
    expect(harness.store.list('runs')).toHaveLength(0);
    expect(harness.store.list('tickets').every(value => value.status === 'ready')).toBe(true);
    expect(harness.store.get('tickets', `${repo.id}/T001`)!.approvedRevision).toBe(first.revision);

    const password = crypto.randomUUID() + crypto.randomUUID();
    database(harness.store).query('INSERT INTO owner VALUES(1,?,?)').run('fixture', await Bun.password.hash(password));
    const api = createApi(harness.store, harness.runtime!);
    const origin = 'http://127.0.0.1:4310';
    const login = await api(new Request(origin + '/api/login', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'fixture', password }) }));
    const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
    const { csrf } = await login.json() as { csrf: string };
    const headers = { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json', 'X-CSRF-Token': csrf };
    const recheck = (handoffId: string, authenticated = true) => api(new Request(`${origin}/api/repos/${repo.id}/reconcile-workspace`, { method: 'POST', headers: authenticated ? headers : { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ handoffId }) }));
    expect((await recheck(gate.id, false)).status).toBe(401);
    expect((await recheck('stale')).status).toBe(409);
    expect((await recheck(gate.id)).status).toBe(409);
    expect(await readFile(join(repo.path, 'operator.txt'), 'utf8')).toBe('unrelated operator work\n');
    await rename(join(repo.path, 'operator.txt'), join(harness.root, 'preserved-operator.txt'));
    await harness.runtime!.reconcile();
    expect(harness.store.list('runs')).toHaveLength(0); // Merely becoming clean cannot clear gate.
    expect((await recheck(gate.id)).status).toBe(200);
    const run = await running(harness);
    await finish(harness, run);
    const after = harness.store.get('repos', repo.id)!.handoff!;
    expect(after.runId).toBe(run.id);
    expect(after.files).toContain('proof.txt');
    await harness.runtime!.reconcile();
    expect(harness.store.list('runs')).toHaveLength(1);
    const done = await api(new Request(`${origin}/api/tickets/${repo.id}/T001/action`, { method: 'POST', headers, body: JSON.stringify({ action: 'done', revision: first.revision }) }));
    expect(done.status).toBe(200);
    expect(harness.store.get('repos', repo.id)!.handoff!.id).toBe(after.id);
    expect((await recheck(after.id)).status).toBe(409);
    await rename(join(repo.path, 'proof.txt'), join(harness.root, 'preserved-proof.txt'));
    const reviewed = harness.store.get('runs', run.id)!;
    harness.store.save('runs', { ...reviewed, status: 'paused' });
    expect((await recheck(after.id)).status).toBe(409); // Even clean work cannot bypass an owned slot.
    expect(harness.store.get('repos', repo.id)!.handoff!.id).toBe(after.id);
    harness.store.save('runs', reviewed);
    const unavailable = await inspectWorkspaceHandoff({ ...repo, path: join(harness.root, 'missing-repository') });
    expect(unavailable?.reason).toContain('inspection unavailable');
    harness.store.setSettings({ ...harness.store.settings(), paused: true });
    expect((await recheck(after.id)).status).toBe(200);
    expect(harness.store.get('repos', repo.id)!.handoff).toBeUndefined();
    await harness.runtime!.reconcile();
    expect(harness.store.list('runs')).toHaveLength(1); // Global pause still applies.
    expect(await readFile(join(harness.root, 'preserved-operator.txt'), 'utf8')).toBe('unrelated operator work\n');
    expect(await readFile(join(harness.root, 'preserved-proof.txt'), 'utf8')).toBe('verified\n');
  });
}, 15_000);

test('duplicate real fs.watch events launch once without manual scheduler wakes', async () => {
  await withHarness(async harness => {
    const repo = await repository(harness, 'watched');
    const value = await ticket(harness, repo);
    await start(harness);
    // Drain createRuntime's initial wake while scheduling remains globally paused.
    await Bun.sleep(1_200);
    expect(harness.store.list('runs')).toHaveLength(0);
    const observed: string[] = [];
    const observer = watch(join(repo.path, '.omp-backlog'), { recursive: true }, (_event, name) => observed.push(String(name)));
    try {
      harness.store.setSettings({ ...harness.store.settings(), paused: false });
      const path = join(repo.path, '.omp-backlog', 'tickets', value.id, 'ticket.md');
      for (let index = 0; index < 6; index++) { await writeFile(path, value.markdown); await Bun.sleep(30); }
      await waitFor('multiple operating-system watch deliveries', () => observed.length >= 2);
      const run = await running(harness);
      expect(harness.store.list('runs')).toHaveLength(1);
      expect((await events(repo)).filter(event => event.event === 'spawn')).toHaveLength(1);
      await finish(harness, run);
      // More physical writes must not replay completed work in automatic mode.
      await writeFile(path, value.markdown);
      await Bun.sleep(1_300);
      expect(harness.store.list('runs')).toHaveLength(1);
    } finally { observer.close(); }
  }, { paused: true });
}, 15_000);

test('provider failure after successful prompt admission fails the run and never infers completion', async () => {
  await withHarness(async harness => {
    const repo = await repository(harness, 'provider-failure', 0, 'provider-failure');
    await ticket(harness, repo);
    await start(harness);
    const run = await waitFor('provider failure and observed shutdown', () => harness.store.list('runs').find(value => value.status === 'failed' && value.pid === null));
    const log = await events(repo);
    expect(log.some(event => event.event === 'prompt-admitted')).toBe(true);
    expect(log.some(event => event.event === 'executing')).toBe(true);
    expect(log.some(event => event.event === 'result-accepted')).toBe(false);
    expect(run.error).toContain('Deterministic provider failure after admission');
    expect(run.evidence).toEqual([]);
    expect(run.conversation?.some(entry => entry.text.includes('Partial investigation before provider failure.'))).toBe(true);
    expect(run.conversation?.some(entry => entry.state === 'running')).toBe(false);
    expect(run.conversation?.find(entry => entry.toolName === 'read')?.state).toBe('error');
    expect(harness.store.get('tickets', `${repo.id}/T001`)?.status).toBe('failed');
    await harness.runtime!.reconcile();
    expect(harness.store.list('runs')).toHaveLength(1);
  });
}, 15_000);

test('uncapped ticket omits native token budget, keeps accounting/compaction and still stops at its original deadline', async () => {
  await withHarness(async harness => {
    const repo = await repository(harness, 'uncapped', 0, 'tokens');
    const selected = await ticket(harness, repo);
    harness.store.save('tickets', { ...selected, status: 'ready', execution: { tokenBudget: null } });
    await start(harness);
    const first = await running(harness);
    const sampled = await waitFor('usage reaches the inherited finite cap without stopping', () => {
      const current = harness.store.get('runs', first.id);
      return current?.status === 'running' && current.progress?.tokens?.total === 7 ? current : undefined;
    });
    expect(sampled.configuration?.tokenBudget).toBeNull();
    expect(sampled.progress?.tokenBudget).toBeNull();
    expect(sampled.progress?.compaction?.enabled).toBe(true);
    const created = (await events(repo)).find(event => event.command === 'goal' && event.op === 'create');
    expect(created).toBeDefined(); expect(Object.hasOwn(created!, 'tokenBudget')).toBe(false);
    await harness.runtime!.control(first.id, 'pause');
    harness.store.setSettings({ ...harness.store.settings(), tokenBudget: 9000000, timeLimitMinutes: 60 });
    await harness.runtime!.control(first.id, 'resume');
    const resumed = await running(harness);
    expect(resumed.progress?.tokenBudget).toBeNull();
    expect(resumed.progress?.deadline).toBe(first.progress?.deadline);
    expect(resumed.sessionId).toBe(first.sessionId);
    const failed = await waitFor('original time limit stops uncapped work', () => {
      const current = harness.store.get('runs', first.id);
      return current?.status === 'failed' && current.pid === null ? current : undefined;
    });
    expect(failed.error).toContain('Execution time budget exhausted');
    expect(harness.store.list('runs')).toHaveLength(1);
  }, { tokenBudget: 7, timeLimitMinutes: 0.15 });
}, 20_000);

test('a retired workspace model sends no prompt; a saved ticket override needs explicit retry and starts the exact replacement', async () => {
  await withHarness(async harness => {
    const repo = await repository(harness, 'retired-model');
    const selected = await ticket(harness, repo);
    await start(harness);
    const failed = await waitFor('stale model rejection and observed child exit', () => harness.store.list('runs').find(run => run.status === 'failed' && run.pid === null));
    expect(failed.configuration?.model).toBe('fixture/retired');
    expect(failed.error).toContain('OMP model "fixture/retired" is unavailable. No ticket prompt was sent.');
    expect(failed.error).toContain('under this ticket’s Execution tab, then retry');
    expect(await events(repo)).toEqual([]);
    await expect(readFile(join(repo.path, 'proof.txt'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });

    const saved = { ...harness.store.get('tickets', `${repo.id}/${selected.id}`)!, execution: { model: 'fixture/ticket-model' } };
    harness.store.save('tickets', saved);
    await harness.runtime!.reconcile();
    expect(harness.store.list('runs')).toHaveLength(1);

    applyTicketAction(harness.store, saved, { action: 'retry' });
    harness.runtime!.wake();
    const replacement = await running(harness);
    expect(replacement.id).not.toBe(failed.id);
    expect(replacement.progress?.model).toBe('fixture/ticket-model');
    expect(harness.store.settings().model).toBe('fixture/retired');
    await finish(harness, replacement);
    expect(await readFile(join(repo.path, 'proof.txt'), 'utf8')).toBe('verified\n');
  }, { model: 'fixture/retired' });
}, 10_000);

test('ticket model/budget are snapshotted and native compaction does not change resume limits', async () => {
  await withHarness(async harness => {
    const repo = await repository(harness, 'ticket-settings');
    const selected = await ticket(harness, repo);
    const execution = { model: 'fixture/ticket-model', thinking: 'high', tokenBudget: 30000 };
    harness.store.save('tickets', { ...selected, execution });
    await start(harness);
    const before = await running(harness);
    expect(before.configuration).toMatchObject(execution);
    expect(before.progress?.model).toBe(execution.model);
    expect(before.progress?.tokenBudget).toBe(30000);
    expect(before.progress?.compaction?.enabled).toBe(true);
    await harness.runtime!.control(before.id, 'pause');
    harness.store.setSettings({ ...harness.store.settings(), model: 'fixture/new-global', tokenBudget: null });
    await harness.runtime!.control(before.id, 'resume');
    const resumed = await running(harness);
    expect(resumed.sessionId).toBe(before.sessionId);
    expect(resumed.progress?.model).toBe(execution.model);
    expect(resumed.progress?.tokenBudget).toBe(30000);
    expect(resumed.progress?.deadline).toBe(before.progress?.deadline);
    expect((await events(repo)).some(event => event.command === 'set_auto_compaction')).toBe(true);
  });
}, 15_000);

test('OMP form questions reach the operator as parsed fields and only offered answers are sent back', async () => {
  await withHarness(async harness => {
    const repo = await repository(harness, 'form-dialog', 0, 'form-dialog');
    await ticket(harness, repo);
    await start(harness);
    const asking = await waitFor('a parsed form dialog', () => harness.store.list('runs').find(run => run.repoId === repo.id && run.status === 'running' && run.dialog?.method === 'form'));
    expect(asking.dialog).not.toHaveProperty('html');
    expect(asking.dialog?.form).toEqual({
      intro: ['Fixture completion barrier'],
      fields: [
        { kind: 'choice', name: 'go', label: 'Next step', multiple: false, options: [{ value: 'wait', label: 'Keep waiting' }, { value: 'finish', label: 'Finish the ticket' }], initial: ['wait'] },
        { kind: 'text', name: 'note', label: 'Note', multiline: false, initial: '' },
      ],
    });
    await expect(harness.runtime!.answer(asking.id, { id: 'finish', data: { go: 'approve-everything' } })).rejects.toThrow('choose an offered option');
    await expect(harness.runtime!.answer(asking.id, { id: 'finish', data: { extra: 'x' } })).rejects.toThrow('Unknown form field extra');
    await expect(harness.runtime!.answer(asking.id, { id: 'finish', value: 'finish' })).rejects.toThrow('Answer shape does not match');
    await harness.runtime!.answer(asking.id, { id: 'finish', data: { go: 'finish', note: 'done' } });
    const ended = await waitFor('settled after the form answer', () => { const run = harness.store.get('runs', asking.id); return run?.status === 'needs_review' && run.pid === null ? run : undefined; });
    expect(ended.dialog).toBeNull();
  });
}, 15_000);

test('operator compaction asks OMP to compact a running ticket without ending the run', async () => {
  await withHarness(async harness => {
    const repo = await repository(harness, 'manual-compaction', 0, 'manual-compaction');
    await ticket(harness, repo);
    await start(harness);
    const before = await waitFor('a running child', () => harness.store.list('runs').find(run => run.repoId === repo.id && run.status === 'running'));
    // Setup must finish before compaction is accepted.
    await waitFor('compaction accepted', async () => { try { await harness.runtime!.control(before.id, 'compact'); return true; } catch { return false; } });
    const compacted = await waitFor('requested compaction recorded', () => {
      const run = harness.store.get('runs', before.id);
      return run?.progress?.compaction?.lastEvent === 'Requested OMP compaction ended' && run;
    });
    expect(compacted.status).toBe('running');
    expect(compacted.progress?.compaction?.lastCompletedAt).toBeNumber();
    expect(JSON.stringify(compacted.progress)).not.toContain('Synthetic manual summary');
    const commands = (await events(repo)).filter(event => event.event === 'command').map(event => event.command);
    expect(commands).toContain('compact');
    // OMP continued by itself (fixture never settled), so the host sent no extra prompt.
    expect(commands.slice(commands.indexOf('compact')).filter(command => command === 'prompt')).toHaveLength(0);
    const asking = await waitFor('question after compaction', () => { const run = harness.store.get('runs', before.id); return run?.dialog ? run : undefined; });
    await expect(harness.runtime!.control(before.id, 'compact')).rejects.toThrow('Answer the pending question');
    const ended = await finish(harness, asking);
    expect(ended.status).toBe('needs_review');
    await expect(harness.runtime!.control(before.id, 'compact')).rejects.toThrow('Only an owned running ticket');
  });
}, 15_000);

test('native compaction completion time survives polling and resume; unsuccessful events cannot overwrite it', async () => {
  await withHarness(async harness => {
    const repo = await repository(harness, 'compaction', 0, 'compaction');
    await ticket(harness, repo);
    await start(harness);
    const before = await running(harness);
    const completedAt = before.progress?.compaction?.lastCompletedAt;
    expect(completedAt).toBeNumber();
    expect(completedAt!).toBeGreaterThanOrEqual(before.started);
    expect(before.progress?.compaction?.active).toBe(false);
    expect(JSON.stringify(before.progress)).not.toContain('Synthetic summary');
    await harness.runtime!.control(before.id, 'pause');
    expect(harness.store.get('runs', before.id)?.progress?.compaction?.lastCompletedAt).toBe(completedAt);
    await harness.runtime!.control(before.id, 'resume');
    const resumed = await running(harness);
    expect(resumed.progress?.compaction?.lastCompletedAt).toBe(completedAt);
    expect(resumed.progress?.compaction?.lastEvent).toBe('Native OMP compaction ended');
    expect(resumed.progress?.compaction?.active).toBe(false);
    expect(resumed.progress?.tokenBudget).toBe(before.progress?.tokenBudget);
    expect(resumed.progress?.deadline).toBe(before.progress?.deadline);
    const ended = await finish(harness, resumed);
    expect(ended.progress?.compaction?.lastCompletedAt).toBe(completedAt);
  });
}, 15_000);

test('pause retains the claim and legacy resume preserves recorded limits, session and immutable run', async () => {
  await withHarness(async harness => {
    const repo = await repository(harness, 'paused');
    await ticket(harness, repo);
    await ticket(harness, repo, 'T002');
    await start(harness);
    const before = await running(harness);
    const session = await readFile(before.sessionFile!, 'utf8');
    await harness.runtime!.control(before.id, 'pause');
    const paused = harness.store.get('runs', before.id)!;
    expect(paused.status).toBe('paused');
    expect(paused.pid).toBeNull();
    expect(paused.finished).toBeNull();
    expect(paused.progress?.phase).toBe('Paused; execution slot retained');
    // Older runs have progress limits but no configuration snapshot.
    harness.store.save('runs', { ...paused, configuration: undefined });
    harness.store.setSettings({ ...harness.store.settings(), tokenBudget: null, timeLimitMinutes: 60 });
    await harness.runtime!.reconcile();
    expect(harness.store.list('runs')).toHaveLength(1);
    await harness.runtime!.control(before.id, 'resume');
    const resumed = await running(harness);
    expect(resumed.id).toBe(before.id);
    expect(resumed.started).toBe(before.started);
    expect(resumed.revision).toBe(before.revision);
    expect(resumed.snapshot).toBe(before.snapshot);
    expect(resumed.sessionId).toBe(before.sessionId);
    expect(resumed.sessionFile).toBe(before.sessionFile);
    expect(resumed.progress?.tokenBudget).toBe(before.progress?.tokenBudget);
    expect(resumed.progress?.deadline).toBe(before.progress?.deadline);
    expect(resumed.pid).not.toBe(before.pid);
    expect(await readFile(resumed.sessionFile!, 'utf8')).toBe(session);
    const log = await events(repo);
    expect(log.filter(event => event.event === 'spawn').map(event => event.resumed)).toEqual([false, true]);
    const resumedCommands = log.filter(event => event.pid === resumed.pid && event.event === 'command');
    expect(resumedCommands.filter(event => event.command === 'goal').map(event => event.op)).toEqual(['pause', 'resume']);
    expect(resumedCommands.findIndex(event => event.command === 'prompt')).toBeLessThan(resumedCommands.findIndex(event => event.command === 'goal' && event.op === 'resume'));
    await finish(harness, resumed);
  });
}, 15_000);

test('editing active requirements cannot apply old evidence to the new revision or silently replay it', async () => {
  await withHarness(async harness => {
    const repo = await repository(harness, 'edited');
    const original = await ticket(harness, repo);
    await start(harness);
    const run = await running(harness);
    const updated = await writeTicket(harness.store, repo, original.markdown.replace('Write a disposable proof file.', 'Write an updated disposable proof file.'), original.revision, original.id);
    expect(updated.revision).not.toBe(run.revision);
    expect(updated.status).toBe('running');
      const completed = await finish(harness, run);
    expect(completed.revision).toBe(original.revision);
    expect(completed.evidence).toHaveLength(1);
    expect(await readFile(join(completed.snapshot, 'ticket.md'), 'utf8')).toBe(original.markdown);
    const current = harness.store.get('tickets', `${repo.id}/${original.id}`)!;
    expect(current.revision).toBe(updated.revision);
    expect(current.status).toBe('draft');
    expect(current.approvedRevision).toBeNull();
    await harness.runtime!.reconcile();
    expect(harness.store.list('runs')).toHaveLength(1);
  });
}, 15_000);

test('blocked result stops an unsettled goal without completing it or rerunning; proof and feedback survive fresh attempts', async () => {
  await withHarness(async harness => {
    const repo = await repository(harness, 'blocked', 0, 'blocked');
    await ticket(harness, repo);
    await start(harness);
    const run = await running(harness);
    await harness.runtime!.answer(run.id, { id: 'finish', value: 'finish' });
    const blocked = await waitFor('host-owned blocked shutdown', () => {
      const value = harness.store.get('runs', run.id);
      return value?.status === 'blocked' && value.pid === null ? value : undefined;
    });
    expect(blocked.blocker).toContain('Operator supplies prerequisite');
    expect(blocked.blockerDetails?.suggestedPrompt).toContain('Recheck this prerequisite');
    expect(blocked.progress?.phase).toBe('Owned child work stopped');
    expect(blocked.progress?.compaction?.enabled).toBe(true);
    expect(blocked.progress?.context?.window).toBe(1000);
    const log = await events(repo);
    expect(log.some(event => event.command === 'goal' && event.op === 'pause')).toBe(true);
    expect(log.some(event => event.op === 'complete')).toBe(false);
    await harness.runtime!.reconcile();
    expect(harness.store.list('runs')).toHaveLength(1);

    // Simulate an operator-authorized next attempt; API feedback validation has separate coverage.
    const message = 'Check the alternate user entry point.';
    harness.store.save('runs', { ...blocked, reviewFeedback: { message, recorded: Date.now() }, recoveryNote: { id: 'reviewed-note', revision: blocked.revision, instructions: 'Probe the missing fixture before repair.', recorded: Date.now(), reviewed: Date.now() } });
    harness.store.setSettings({ ...harness.store.settings(), engineeringMode: 'standard' });
    await writeFile(join(repo.path, 'fixture.json'), JSON.stringify({ scenario: 'hold', expectedFeedback: message }));
    const selected = harness.store.get('tickets', `${repo.id}/T001`)!;
    harness.store.save('tickets', { ...selected, status: 'ready' });
    harness.runtime!.wake();
    const next = await running(harness);
    expect(next.id).not.toBe(blocked.id);
    expect(next.recoveryContext?.sourceRunId).toBe(blocked.id);
    expect(next.recoveryContext?.note.instructions).toContain('Probe the missing fixture');
    expect(next.configuration?.engineeringMode).toBe('pstack');
    const completed = await finish(harness, next);
    expect(completed.verification).toHaveLength(1);
    const artifact = completed.verification![0]!.artifact!;
    expect(await readFile(join(harness.store.dataDir, 'proof', completed.id, artifact.id), 'utf8')).toBe('verified\n');
    expect(harness.store.get('runs', blocked.id)!.reviewFeedback!.message).toBe(message);
  });
}, 15_000);


test('reviewed standard recovery restart cannot inherit a later pstack default or override', async () => {
  await withHarness(async harness => {
    const repo = await repository(harness, 'standard-recovery', 0, 'blocked');
    await ticket(harness, repo);
    await start(harness);
    const first = await running(harness);
    await harness.runtime!.answer(first.id, { id: 'finish', value: 'finish' });
    const blocked = await waitFor('standard blocked shutdown', () => {
      const run = harness.store.get('runs', first.id);
      return run?.status === 'blocked' && run.pid === null ? run : undefined;
    });
    harness.store.save('runs', { ...blocked, recoveryNote: { id: 'reviewed-note', revision: blocked.revision, instructions: 'Recheck original proof', recorded: Date.now(), reviewed: Date.now() } });
    harness.store.setSettings({ ...harness.store.settings(), engineeringMode: 'pstack' });
    const selected = harness.store.get('tickets', `${repo.id}/T001`)!;
    harness.store.save('tickets', { ...selected, execution: { engineeringMode: 'pstack' }, status: 'ready', approvedRevision: selected.revision });
    await writeFile(join(repo.path, 'fixture.json'), JSON.stringify({ scenario: 'disabled-plugin' }));
    await harness.runtime!.close();
    harness.runtime = null;
    await start(harness);
    const next = await running(harness);
    expect(next.configuration?.engineeringMode).toBe('standard');
    expect(next.recoveryContext?.sourceRunId).toBe(blocked.id);
    await finish(harness, next);
    expect((await events(repo)).some(event => event.command === 'get_available_commands' || event.event === 'native-skill-record')).toBe(false);
  }, { engineeringMode: 'standard' });
}, 20000);
test('startup terminates an identity-matched surviving child before interrupting it, without replay', async () => {
  await withHarness(async harness => {
    const repo = await repository(harness, 'recovery');
    const selected = await ticket(harness, repo);
    const id = 'surviving-run';
    const directory = join(harness.store.dataDir, 'runtime', id);
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, 'ticket.json'), JSON.stringify(selected));
    await writeFile(join(directory, 'config.yml'), '');
    const child = spawn(harness.executable, ['--config', join(directory, 'config.yml'), '--session-dir', join(directory, 'sessions')], { cwd: repo.path, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const exited = once(child, 'close');
    child.stdout.resume(); child.stderr.resume();
    try {
      await waitFor('surviving fixture startup', async () => (await events(repo)).find(event => event.event === 'spawn'));
      const pid = child.pid!;
      const stat = await readFile(`/proc/${pid}/stat`, 'utf8');
      const startTime = stat.slice(stat.lastIndexOf(')') + 2).trim().split(/\s+/)[19];
      await writeFile(join(directory, 'identity.json'), JSON.stringify({ pid, start: startTime, boot: (await readFile('/proc/sys/kernel/random/boot_id', 'utf8')).trim() }));
      const run: Run = { id, repoId: repo.id, ticketId: selected.id, revision: selected.revision, status: 'running', started: Date.now(), finished: null, pid, sessionId: null, sessionFile: null, snapshot: '', transcript: '', evidence: [], blocker: null, changedFiles: '', dialog: null, error: null };
      harness.store.save('runs', run);
      harness.store.save('tickets', { ...selected, status: 'running', runId: id });
      await start(harness);
      expect((await exited)[1]).toBe('SIGTERM');
      await harness.runtime!.reconcile();
      expect(harness.store.get('runs', id)?.status).toBe('interrupted');
      expect(harness.store.get('runs', id)?.pid).toBeNull();
      expect(harness.store.get('tickets', `${repo.id}/${selected.id}`)?.status).toBe('interrupted');
      await harness.runtime!.reconcile();
      expect(harness.store.list('runs')).toHaveLength(1);
      const log = await events(repo);
      expect(log.filter(event => event.event === 'spawn')).toHaveLength(1);
      expect(log.filter(event => event.event === 'command')).toHaveLength(0);
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      await exited;
    }
  });
}, 15_000);

for (const limit of ['time', 'tokens'] as const) {
  test(`${limit} limit transitions through stopping to failed without releasing a live child or replaying`, async () => {
    await withHarness(async harness => {
      const repo = await repository(harness, limit, 0, limit === 'tokens' ? 'tokens' : 'hold');
      await ticket(harness, repo);
      await start(harness);
      const run = await running(harness);
      const transitions: Run[] = [];
      const unsubscribe = subscribe(harness.store, () => {
        const current = harness.store.get('runs', run.id);
        if (current) transitions.push(current);
      });
      let failed: Run;
      try {
        failed = await waitFor(`${limit} budget failure`, () => {
          const current = harness.store.get('runs', run.id);
          return current?.status === 'failed' && current.pid === null ? current : undefined;
        });
      } finally { unsubscribe(); }
      expect(transitions.some(value => value.status === 'stopping' && value.pid === run.pid)).toBe(true);
      expect(transitions.at(-1)?.status).toBe('failed');
      expect(failed.error).toContain(`Execution ${limit === 'tokens' ? 'token' : 'time'} budget exhausted`);
      expect(failed.evidence).toEqual([]);
      expect(harness.store.get('tickets', `${repo.id}/T001`)?.status).toBe('failed');
      const log = await events(repo);
      expect(log.some(event => event.event === 'exit')).toBe(true);
      if (limit === 'tokens') expect(log.some(event => event.command === 'get_session_stats')).toBe(true);
      if (limit === 'tokens') {
        expect(failed.progress?.tokens?.total).toBe(7);
        expect(failed.progress?.tokens?.basis).toContain('cache reads excluded');
      }
      await harness.runtime!.reconcile();
      expect(harness.store.list('runs')).toHaveLength(1);
    }, limit === 'time' ? { timeLimitMinutes: 0.05 } : { tokenBudget: 7 });
  }, 15_000);
}
