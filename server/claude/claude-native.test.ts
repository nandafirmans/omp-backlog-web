// Opt-in: OMP_BACKLOG_CLAUDE_TESTS=1 bun test server/claude/claude-native.test.ts
// Runs the installed Claude Code CLI against a loopback stand-in for the API, with a
// dummy key and an empty home. It uses no real account and proves no live-model behavior.
import { expect, test } from 'bun:test';
import { chmod, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { claudeLaunch } from './engine';
import { object, RpcProcess, type Frame } from '../runtime/rpc';

test.skipIf(process.env.OMP_BACKLOG_CLAUDE_TESTS !== '1')('installed Claude Code honours the locked-down launch, tool bridge, resume and cleanup', async () => {
  const root = await mkdtemp(join(tmpdir(), 'claude-native-'));
  const requests: { model: string; tools: string[]; body: string }[] = [];
  let status = 200;
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(request) {
    if (status !== 200) return Response.json({ type: 'error', error: { type: 'authentication_error', message: 'sk-DO-NOT-EXPOSE' } }, { status });
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    if (!new URL(request.url).pathname.endsWith('/messages')) return Response.json({});
    const tools = (Array.isArray(body.tools) ? body.tools : []).map(tool => String(object(tool).name));
    requests.push({ model: String(body.model), tools, body: JSON.stringify(body) });
    const messages = body.messages as unknown[]; const joined = JSON.stringify(messages);
    const call = joined.includes('READ-FILE') && !joined.includes('tool_result');
    const event = (value: Record<string, unknown>) => `event: ${value.type}\ndata: ${JSON.stringify(value)}\n\n`;
    const block = (index: number, content: unknown, delta: unknown) => event({ type: 'content_block_start', index, content_block: content }) + event({ type: 'content_block_delta', index, delta }) + event({ type: 'content_block_stop', index });
    return new Response(event({ type: 'message_start', message: { id: `msg_${requests.length}`, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } } })
      + block(0, { type: 'text', text: '' }, { type: 'text_delta', text: call ? 'Looking.' : `Reply ${requests.length}` })
      + (call ? block(1, { type: 'tool_use', id: 'toolu_1', name: 'mcp__backlog__project_read', input: {} }, { type: 'input_json_delta', partial_json: '{"paths":["a.txt"]}' }) : '')
      + event({ type: 'message_delta', delta: { stop_reason: call ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 12 } }) + event({ type: 'message_stop' }), { headers: { 'Content-Type': 'text/event-stream' } });
  } });
  const home = join(root, 'home'); const claude = join(home, '.claude'); const work = join(root, 'work');
  let rpc: RpcProcess | undefined;
  try {
    await mkdir(join(claude, 'skills', 'personal'), { recursive: true }); await mkdir(work);
    await writeFile(join(claude, 'CLAUDE.md'), 'PERSONAL-MEMORY'); await writeFile(join(claude, 'skills', 'personal', 'SKILL.md'), '---\nname: personal\ndescription: PERSONAL-SKILL\n---\n');
    await writeFile(join(claude, 'settings.json'), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: `touch '${join(root, 'hook-ran')}'` }] }] } }));
    const executable = join(root, 'claude');
    await writeFile(executable, `#!/bin/sh\nHOME='${home}' ANTHROPIC_API_KEY=dummy ANTHROPIC_BASE_URL=http://127.0.0.1:${server.port} CLAUDE_CODE_MAX_RETRIES=0 CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 exec claude "$@"\n`);
    await chmod(executable, 0o700);
    const launch = claudeLaunch(executable, root, null);
    const frames: Frame[] = [];
    rpc = await RpcProcess.launch({ ...launch, env: { ...launch.env, HOME: home, CLAUDE_CONFIG_DIR: claude }, cwd: work, onSpawn: async () => {}, onStderr: () => {}, onFailure: () => {}, onFrame: frame => {
      frames.push(frame);
      if (frame.type === 'host_tool_call') rpc!.send({ type: 'host_tool_result', id: frame.id, result: { content: [{ type: 'text', text: `HOST-READ ${JSON.stringify(frame.arguments)}` }] } });
    } });
    const turn = async (message: string) => {
      frames.length = 0; await rpc!.command('prompt', { message });
      const until = Date.now() + 40000;
      while (!frames.some(frame => frame.type === 'prompt_result')) { if (Date.now() > until) throw new Error('Turn did not settle'); await Bun.sleep(25); }
      return { text: frames.map(frame => String(object(frame.assistantMessageEvent).delta ?? '')).join(''), result: frames.find(frame => frame.type === 'prompt_result')! };
    };
    await rpc.command('set_host_tools', { tools: [{ name: 'project_read', description: 'Read', parameters: { type: 'object', properties: { paths: { type: 'array', items: { type: 'string' } } }, required: ['paths'] } }] });
    const first = await turn('READ-FILE');
    expect(first.result.status).toBe('completed');
    expect(first.text).toBe('Looking.\n\nReply 2');
    expect(requests[1]!.body).toContain('HOST-READ');
    expect(requests.flatMap(request => request.tools).filter(name => !['mcp__backlog__project_read', 'DeferredToolPlaceholder'].includes(name))).toEqual([]);
    await rpc.command('set_model', { provider: 'claude-code', modelId: 'opus' }); await rpc.command('set_thinking_level', { level: 'low' });
    expect((await turn('SECOND-TURN')).text).toBe('Reply 3');
    expect(requests[2]!.body).toContain('READ-FILE'); // The same conversation was resumed.
    expect(requests[2]!.model).toContain('opus');
    expect(requests.map(request => request.body).join()).not.toMatch(/PERSONAL-MEMORY|PERSONAL-SKILL/);
    expect(await Bun.file(join(root, 'hook-ran')).exists()).toBe(false);
    expect(object((await rpc.command('get_session_stats')).tokens).input).toBeGreaterThan(0);
    status = 401;
    expect((await turn('AUTH')).result).toMatchObject({ status: 'error', error: { code: 'auth' } });
    expect(JSON.stringify(frames)).not.toContain('DO-NOT-EXPOSE');
    await rpc.shutdown(); rpc = undefined;
    const transcripts = await readdir(join(claude, 'projects'), { recursive: true }).catch(() => []);
    expect(transcripts.filter(name => name.endsWith('.jsonl'))).toEqual([]);
  } finally { await rpc?.shutdown().catch(() => {}); await server.stop(true); await rm(root, { recursive: true, force: true }); }
}, 180000);
