import { expect, test } from 'bun:test';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentWorkspaceSnapshot } from '../../shared/agent-workspace-contracts';
import type { Repo, Store } from '../../shared/contracts';
import type { DraftSnapshot } from '../../shared/drafting-contracts';
import { handleAgentWorkspaceRequest } from '../drafting/agent-workspaces';
import { closeDrafts } from '../drafting/drafting';
import { settleResponseOperations } from '../drafting/response-operations';
import { HttpError } from '../http/http';
import { closeStore, createStore } from '../store';
import { checkClaude, claudeEnv, discoverClaudeModels } from './engine';

interface Context { root: string; store: Store; executable: string; log(): Promise<Record<string, unknown>[]>; call(path?: string, method?: string, value?: unknown): Promise<Response>; connect(): Promise<{ id: string; draft: DraftSnapshot }>; ask(id: string, prompt: string, files?: File[]): Promise<DraftSnapshot> }
async function fixture(run: (context: Context) => Promise<void>, mode = 'ok') {
  const root = await mkdtemp(join(tmpdir(), 'claude-chat-test-'));
  const store = createStore(join(root, 'private'));
  const previousKey = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'must-not-reach-claude';
  try {
    const repo: Repo = { id: 'repo', name: 'claude fixture', path: join(root, 'repo'), git: false, mode: 'paused', lastStarted: 0 };
    await mkdir(repo.path); await writeFile(join(repo.path, 'source.txt'), 'project fixture body'); await writeFile(join(repo.path, '.env'), 'SECRET_VALUE');
    const executable = join(root, 'claude-fixture'); const logPath = join(root, 'claude.jsonl');
    await writeFile(logPath, '');
    const quote = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;
    await writeFile(executable, `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(join(import.meta.dir, '../fixtures/claude-child.ts'))} ${mode} ${quote(logPath)} "$@"\n`);
    await chmod(executable, 0o700);
    // OMP must never be needed for Claude chat, so its path is deliberately unusable.
    store.setSettings({ ...store.settings(), executable: '/missing-omp', chatEngine: 'claude', claudeExecutable: executable, roots: [repo.path] });
    store.save('repos', repo);
    const call: Context['call'] = async (path = '', method = 'GET', value) => {
      const url = `http://localhost/api/repos/repo/agent-workspaces${path}`;
      const headers = new Headers({ 'Idempotency-Key': crypto.randomUUID() });
      if (value !== undefined && !(value instanceof FormData)) headers.set('Content-Type', 'application/json');
      try { return await handleAgentWorkspaceRequest(store, repo, new Request(url, { method, headers, ...(value === undefined ? {} : { body: value instanceof FormData ? value : JSON.stringify(value) }) }), new URL(url).pathname.split('/').filter(Boolean)); }
      catch (error) { if (error instanceof HttpError) return Response.json({ error: error.message }, { status: error.status }); throw error; }
    };
    const connect = async () => {
      const { workspace } = await (await call('', 'POST', {})).json() as AgentWorkspaceSnapshot;
      const { draft } = await (await call(`/${workspace.id}/connect`, 'POST', {})).json() as AgentWorkspaceSnapshot;
      return { id: workspace.id, draft: draft! };
    };
    const ask = async (id: string, prompt: string, files: File[] = []) => {
      const data = new FormData(); data.set('prompt', prompt); data.set('excluded', '[]'); data.set('intent', 'discussion');
      for (const file of files) data.append('files', file);
      const sent = await call(`/${id}/session/turn`, 'POST', data);
      if (!sent.ok) throw new Error(await sent.text());
      const until = Date.now() + 15000;
      while (Date.now() < until) {
        const value = await (await call(`/${id}/session`)).json() as DraftSnapshot;
        if (value.status !== 'busy') return value;
        await Bun.sleep(50);
      }
      throw new Error('Claude fixture did not settle');
    };
    await run({ root, store, executable, call, connect, ask, log: async () => (await readFile(logPath, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line)) });
    expect(store.list('runs')).toEqual([]);
  } finally {
    await closeDrafts(store); closeStore(store);
    if (previousKey === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = previousKey;
    await rm(root, { recursive: true, force: true });
  }
}

test('Claude Code never receives API keys, tokens, endpoint overrides or cloud-provider switches', () => {
  const env = claudeEnv({ PATH: '/bin', HOME: '/home/owner', CLAUDE_CONFIG_DIR: '/config', ANTHROPIC_API_KEY: 'a', ANTHROPIC_AUTH_TOKEN: 'b', ANTHROPIC_BASE_URL: 'c', CLAUDE_CODE_OAUTH_TOKEN: 'd', CLAUDE_CODE_USE_BEDROCK: '1', OPENAI_API_KEY: 'e', NODE_OPTIONS: '--require x' });
  expect(env).toMatchObject({ PATH: '/bin', HOME: '/home/owner', CLAUDE_CONFIG_DIR: '/config' });
  expect(Object.keys(env).filter(name => /ANTHROPIC|API_KEY|OAUTH|BEDROCK|NODE_OPTIONS/.test(name))).toEqual([]);
});

test('chat keeps one Claude session across turns, applies model and effort, and sends images', async () => {
  await fixture(async ({ connect, ask, call, log }) => {
    const { id, draft } = await connect();
    expect(draft.error).toBe('');
    expect(draft.model).toEqual({ provider: 'claude-code', id: 'sonnet' });
    expect(draft.thinkingLevels).toEqual(['default', 'low', 'medium', 'high']);
    const first = await ask(id, 'Hello');
    expect(first.status).toBe('idle');
    expect(first.messages.at(-1)).toMatchObject({ role: 'assistant', text: 'Hello from Claude', status: 'complete', model: 'sonnet' });
    expect((await call(`/${id}/session/model`, 'POST', { provider: 'claude-code', modelId: 'opus' })).status).toBe(200);
    expect((await call(`/${id}/session/model`, 'POST', { thinking: 'low' })).status).toBe(200);
    const png = new File([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64')], 'shot.png');
    expect((await ask(id, 'Again', [png])).status).toBe('idle');
    const [one, two] = await log();
    expect(one).toMatchObject({ model: 'sonnet', allowed: ['mcp__backlog__project_files', 'mcp__backlog__project_read'], images: 0 });
    expect(one!.effort).toBeUndefined();
    expect(two).toMatchObject({ model: 'opus', effort: 'low', resume: one!.session, images: 1 });
  });
}, 30000);

test('project reads go through host authorization and no other tool is reachable', async () => {
  await fixture(async ({ connect, ask, log }) => {
    const { id } = await connect();
    const reply = await ask(id, 'FIXTURE:READ');
    expect(reply.error).toBe('');
    expect(reply.messages.at(-1)!.text).toStartWith('Let me look.\n\n');
    expect(reply.messages.at(-1)!.text).toContain('project fixture body');
    const probe = (await log()).at(-1)!;
    expect(JSON.stringify(probe.tools)).toContain('project_read');
    expect(probe.write).toMatchObject({ code: -32601 });
    expect(probe.secret).toMatchObject({ isError: true });
    expect(JSON.stringify(probe)).not.toContain('SECRET_VALUE');
  });
}, 30000);

test('a completed Claude reply becomes a ticket through a separate tool-free session', async () => {
  await fixture(async ({ connect, ask, call, store, log }) => {
    const { id } = await connect();
    await ask(id, 'Plan an export');
    // The saved response keeps its engine even if the owner switches chat back to OMP.
    store.setSettings({ ...store.settings(), chatEngine: 'omp' });
    expect((await call(`/${id}/responses/1/tickets`, 'POST', {})).status).toBe(202);
    await settleResponseOperations(store);
    const value = await (await call(`/${id}`)).json() as AgentWorkspaceSnapshot;
    expect(value.responseOperations?.[0]).toMatchObject({ state: 'complete' });
    expect(store.list('tickets').map(ticket => ticket.title)).toEqual(['Export visible rows']);
    expect((await log()).at(-1)).toMatchObject({ allowed: [], model: 'sonnet' });
  });
}, 30000);

test('failures give fixed guidance, keep partial text and never expose CLI error text', async () => {
  await fixture(async ({ connect, ask, call }) => {
    const { id } = await connect();
    const limited = await ask(id, 'FIXTURE:LIMIT');
    expect(['failed', 'stopped']).toContain(limited.status);
    expect(limited.messages.at(-1)!.status).toBe('failed');
    // The reason must survive after the process has fully stopped.
    let later = limited;
    while (later.status !== 'stopped') { await Bun.sleep(50); later = await (await call(`/${id}/session`)).json() as DraftSnapshot; }
    expect(later.messages.at(-1)!.error).toContain('usage limit was reached (resets 3pm).');
    expect(JSON.stringify([limited, later])).not.toContain('DO-NOT-EXPOSE');
  });
  await fixture(async ({ connect, ask }) => {
    expect(JSON.stringify(await ask((await connect()).id, 'FIXTURE:AUTH'))).not.toContain('DO-NOT-EXPOSE');
  });
  await fixture(async ({ connect, ask }) => {
    const refused = await ask((await connect()).id, 'Hello');
    expect(refused.messages.at(-1)).toMatchObject({ text: '', status: 'failed', error: expect.stringContaining('read-only tools') });
  }, 'extra-tool');
}, 45000);

test('Stop ends the running Claude process', async () => {
  await fixture(async ({ connect, ask, call, log }) => {
    const { id } = await connect();
    const turn = ask(id, 'FIXTURE:HOLD');
    while (!(await log()).length) await Bun.sleep(30);
    const pid = Number((await log())[0]!.pid);
    const stopped = await (await call(`/${id}/session/cancel`, 'POST', {})).json() as DraftSnapshot;
    expect(stopped.status).toBe('stopped');
    expect((await turn).status).toBe('stopped');
    expect(() => process.kill(pid, 0)).toThrow();
  });
}, 30000);

test('setup problems are reported before any turn, without falling back to OMP', async () => {
  await fixture(async ({ connect, executable }) => {
    const { draft } = await connect();
    expect(draft.status).toBe('failed'); expect(draft.error).toContain('claude auth login');
    await expect(discoverClaudeModels(executable, '')).rejects.toThrow('not signed in');
  }, 'signed-out');
  await fixture(async ({ executable }) => {
    await expect(checkClaude(executable)).rejects.toThrow('was not found');
    await expect(checkClaude('/missing-claude')).rejects.toThrow('was not found');
  }, 'old');
}, 30000);
