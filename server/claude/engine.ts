import { execFile } from 'node:child_process';
import { join } from 'node:path';
import type { Store } from '../../shared/contracts';
import type { DraftModel } from '../../shared/drafting-contracts';
import { HttpError } from '../http/http';
import { object } from '../runtime/rpc';

export type ChatEngine = 'omp' | 'claude';
export const CLAUDE_PROVIDER = 'claude-code';
/** Claude Code has no model listing command. These are its documented "latest model" aliases. */
export const claudeModels: DraftModel[] = [
  { provider: CLAUDE_PROVIDER, id: 'sonnet', name: 'Claude Sonnet (latest)', images: true },
  { provider: CLAUDE_PROVIDER, id: 'opus', name: 'Claude Opus (latest)', images: true },
  { provider: CLAUDE_PROVIDER, id: 'haiku', name: 'Claude Haiku (latest)', images: true },
];
/** `default` leaves effort to Claude Code; other levels are passed to `--effort`. */
export const claudeEfforts = (model: string): string[] => model === 'haiku' ? ['default'] : ['default', 'low', 'medium', 'high'];

export const chatEngine = (store: Store): ChatEngine => store.settings().chatEngine === 'claude' ? 'claude' : 'omp';
export const claudeExecutable = (store: Store): string => store.settings().claudeExecutable || 'claude';
export const engineForProvider = (provider: string): ChatEngine => provider === CLAUDE_PROVIDER ? 'claude' : 'omp';

/**
 * Claude Code signs in and stores its own login; this app never reads it. API keys,
 * tokens and endpoint overrides are withheld so a stray variable cannot silently
 * switch chat from the owner's plan to API billing.
 */
export function claudeEnv(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(source)) {
    if (/^(?:PATH|HOME|USERPROFILE|USER|LOGNAME|LANG|LC_ALL|TZ|TMPDIR|CLAUDE_CONFIG_DIR|SSL_CERT_FILE|SSL_CERT_DIR|NODE_EXTRA_CA_CERTS|HTTPS?_PROXY|ALL_PROXY|NO_PROXY)$/i.test(name)) env[name] = value;
  }
  return { ...env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', DISABLE_AUTOUPDATER: '1', MAX_MCP_OUTPUT_TOKENS: '50000', BUN_CONFIG_NO_CLEAR_TERMINAL: '1' };
}

function output(executable: string, args: string[], cwd?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(executable, args, { cwd, env: claudeEnv(), timeout: 15000, killSignal: 'SIGKILL', maxBuffer: 64 * 1024 }, (error, stdout) => {
      // `auth status` exits nonzero when signed out but still prints its JSON.
      if (error && !stdout.trim()) reject(error); else resolve(stdout.trim());
    });
  });
}

/** Confirms the official CLI is installed and signed in. No model request is made. */
export async function checkClaude(executable: string, cwd?: string): Promise<string> {
  let version: string | undefined;
  try { version = /^(\d+\.\d+\.\d+) \(Claude Code\)$/.exec(await output(executable, ['--version'], cwd))?.[1]; } catch { /* Reported below. */ }
  if (!version) throw new HttpError(503, 'Claude Code was not found. Install it on the computer running this app, or set its path in Settings.');
  let status: Record<string, unknown> = {};
  try { status = object(JSON.parse(await output(executable, ['auth', 'status', '--json'], cwd))); } catch { /* Reported below. */ }
  if (typeof status.loggedIn !== 'boolean') throw new HttpError(503, 'Could not read Claude Code sign-in status. Update Claude Code, then try again.');
  if (!status.loggedIn) throw new HttpError(503, 'Claude Code is not signed in. Run "claude auth login" in a terminal on the computer running this app, then try again.');
  return version;
}

export async function discoverClaudeModels(executable: string, requested: string): Promise<{ models: DraftModel[]; model: string; thinkingLevels: string[] }> {
  await checkClaude(executable);
  const selected = requested ? claudeModels.find(model => `${model.provider}/${model.id}` === requested) : claudeModels[0];
  if (!selected) throw new HttpError(409, 'The selected Claude model is not available. Choose a listed model.');
  return { models: claudeModels, model: `${selected.provider}/${selected.id}`, thinkingLevels: claudeEfforts(selected.id) };
}

/** Runs the adapter that speaks the chat's RPC protocol and calls `claude -p` once per turn. */
export function claudeLaunch(executable: string, directory: string, skills: string | null): { executable: string; args: string[]; env: NodeJS.ProcessEnv } {
  return { executable: process.execPath, args: [join(import.meta.dir, 'claude-rpc.ts'), executable, directory, skills ?? ''], env: claudeEnv() };
}

/** Fixed wording only: CLI and provider error text is never forwarded to the browser. */
export function claudeFailure(error: unknown): string {
  const { code, resets } = object(error);
  const kept = ' Your messages are saved; nothing was retried.';
  if (code === 'auth') return `Claude Code could not sign in. Run "claude auth login" in a terminal on the computer running this app, then reconnect.${kept}`;
  if (code === 'limit') return `Your Claude usage limit was reached${typeof resets === 'string' ? ` (${resets})` : ''}. Wait for it to reset, or switch the chat engine in Settings.${kept}`;
  if (code === 'model') return `Your Claude account cannot use this model. Choose another model and send again.${kept}`;
  if (code === 'overloaded') return `Claude is temporarily unavailable. Try again in a few minutes.${kept}`;
  if (code === 'tools') return `Claude Code did not start with the exact read-only tools this chat allows, so it was stopped.${kept}`;
  return `Claude Code stopped before finishing its reply.${kept}`;
}
