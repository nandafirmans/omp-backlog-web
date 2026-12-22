// Stand-in for the Claude Code CLI: no network, credentials or model. It rejects
// any launch that is not fully locked down, then emits the CLI's stream-json shapes.
import { appendFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const [mode, log, ...args] = process.argv.slice(2);
const note = (value: unknown) => appendFileSync(log!, JSON.stringify(value) + '\n');
const send = (value: unknown) => console.log(JSON.stringify(value));
if (args[0] === '--version') { console.log(mode === 'old' ? 'other 1.0' : '2.1.355 (Claude Code)'); process.exit(0); }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: mode !== 'signed-out' })); process.exit(mode === 'signed-out' ? 1 : 0); }
const value = (flag: string) => args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;
if (!args.includes('--restricted') || !args.includes('--strict-mcp-config') || !args.includes('--disable-slash-commands')
  || value('--tools') !== '' || value('--setting-sources') !== '' || value('--permission-mode') !== 'dontAsk'
  || args.some(arg => /dangerously|bypassPermissions|acceptEdits/.test(arg))
  || Object.keys(process.env).some(name => /^ANTHROPIC_|API_KEY|OAUTH_TOKEN/.test(name))) process.exit(12);
let input = '';
for await (const chunk of process.stdin) input += String(chunk);
const { content } = JSON.parse(input).message;
const text = content.at(-1).text as string;
const allowed = value('--allowedTools')?.split(',') ?? [];
note({ pid: process.pid, model: value('--model'), effort: value('--effort'), session: value('--session-id'), resume: value('--resume'), allowed, images: content.length - 1, text });
send({ type: 'system', subtype: 'init', tools: mode === 'extra-tool' ? [...allowed, 'Bash'] : allowed });
const usage = { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 900000 };
const say = (id: string, parts: string[]) => {
  send({ type: 'stream_event', event: { type: 'message_start', message: { id, usage } } });
  for (const part of parts) send({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: part } } });
  send({ type: 'assistant', message: { id, model: 'fixture', usage, content: [{ type: 'text', text: parts.join('') }] } });
};
const failed = (status: number | null, result: string) => {
  send({ type: 'assistant', message: { id: 'x', model: '<synthetic>', content: [{ type: 'text', text: result }] } });
  send({ type: 'result', subtype: 'success', is_error: true, api_error_status: status, result });
  process.exit(1);
};
const user = JSON.parse(/User message \(JSON string\):\n([^\n]*)/.exec(text)![1]!) as string;
if (user.includes('FIXTURE:HOLD')) { say('m1', ['Partial']); await new Promise(() => { setInterval(() => {}, 1000); }); }
if (user.includes('FIXTURE:LIMIT')) failed(429, "You've hit your session limit · resets 3pm sk-DO-NOT-EXPOSE");
if (user.includes('FIXTURE:AUTH')) failed(401, 'Please run /login sk-DO-NOT-EXPOSE');
if (user.includes('Host extraction contract:\n')) {
  const contract = user.split('Host extraction contract:\n')[1]!;
  const field = (name: string) => JSON.parse(new RegExp(`"${name}":(null|"(?:[^"\\\\]|\\\\.)*")`).exec(contract)![1]!);
  const proposals = [{ key: 'task-first', title: 'Export visible rows', description: 'Why: Requested.\nScope: Visible rows.\nOut-of-scope: Styling.', acceptanceCriteria: ['Rows export'], verification: ['Run the check'], dependsOn: [], sourceReferences: [] }];
  const body = JSON.stringify({ strategy: field('strategy'), sourceWorkspaceId: field('sourceWorkspaceId'), sourcePlanRevisionId: field('sourcePlanRevisionId'), rationale: 'One outcome.', proposals, openQuestions: [] });
  say('m1', ['```json\n', body, '\n```']);
} else if (user.includes('FIXTURE:READ')) {
  say('m1', ['Let me look.']);
  const server = Object.values(JSON.parse(value('--mcp-config')!).mcpServers)[0] as { command: string; args: string[] };
  const child = spawn(server.command, server.args, { stdio: ['pipe', 'pipe', 'ignore'] });
  const waiting = new Map<number, (result: unknown) => void>();
  createInterface({ input: child.stdout }).on('line', line => { const message = JSON.parse(line); waiting.get(message.id)?.(message.result ?? message.error); });
  const rpc = (id: number, method: string, params = {}) => new Promise(resolve => { waiting.set(id, resolve); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
  await rpc(1, 'initialize', { protocolVersion: '2025-06-18' });
  note({ tools: await rpc(2, 'tools/list'), write: await rpc(3, 'tools/call', { name: 'write', arguments: {} }), secret: await rpc(4, 'tools/call', { name: 'project_read', arguments: { paths: ['.env'] } }) });
  const read = await rpc(5, 'tools/call', { name: 'project_read', arguments: { paths: ['source.txt'] } });
  say('m2', [JSON.stringify(read)]);
  child.kill();
} else say('m1', ['Hello ', 'from Claude']);
send({ type: 'result', subtype: 'success', is_error: false, result: '' });
process.exit(0);
