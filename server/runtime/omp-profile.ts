import { execFile } from 'node:child_process';
import { lstat, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { DraftSnapshot } from '../../shared/drafting-contracts';
import { HttpError } from '../http/http';
import { object, RpcProcess } from './rpc';

const MAX_DISCOVERIES = 4;

// Minor/patch upgrades use capability checks; a new OMP major needs review.
// Empty namespaces are established BEFORE loading OMP; --no-tools alone is unsafe.
// Local provider auth stays inside OMP through its existing DB, not application code.
// This reduces capabilities, not OS permissions; it is deliberately not a sandbox.
export const profile = {
  disabledProviders: ['native', 'builtin-defaults', 'agent-plugins', 'agents-md', 'claude-md', 'custom-context-files', 'claude', 'claude-plugins', 'cline', 'agents', 'codex', 'cursor', 'gemini', 'opencode', 'github', 'mcp-json', 'omp-plugins', 'skillshare', 'ssh', 'vscode', 'windsurf', 'managed-skills'],
  extensions: [], autoResume: false, git: { enabled: false },
  goal: { enabled: false, continuationModes: [] }, plan: { enabled: false, defaultOnStartup: false },
  retry: { enabled: false, maxRetries: 0, modelFallback: false, waitForUsageReset: false, usageReservePolicy: 'fail-closed' },
  providers: { cacheWarming: 'off', openaiWebsockets: 'off', openaiLiveSteering: false },
  skills: { enabled: false, enableSkillCommands: false },
  images: { describeForTextModels: false, autoResize: false },
  compaction: { enabled: false }, prewalk: { enabled: false, auto: 'off' },
  features: { unexpectedStopDetection: 'none' },
  advisor: { enabled: false }, memory: { backend: 'off' }, autolearn: { enabled: false },
  startup: { checkUpdate: false, setupWizard: false, showSplash: false, quiet: true },
  marketplace: { autoUpdate: 'off' }, power: { sleepPrevention: 'off' }, magicKeywords: { enabled: false },
  // OMP 19.1+ enables auto-QA by default, which registers a report_issue tool even under --no-tools.
  dev: { autoqa: false },
};

function launchEnv(directory: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (/^(?:PATH|LANG|LC_ALL|TZ|SSL_CERT_FILE|SSL_CERT_DIR|HTTPS?_PROXY|ALL_PROXY|NO_PROXY)$/i.test(name)
      || /^(?:[A-Z0-9_]+_API_KEY|OPENAI_ORG_ID|OPENAI_PROJECT_ID|OMP_AUTH_BROKER_URL|OMP_AUTH_BROKER_TOKEN)$/.test(name)) env[name] = value;
  }
  return { ...env, HOME: join(directory, 'home'), USERPROFILE: join(directory, 'home'),
    PI_CODING_AGENT_DIR: join(directory, 'home', '.omp', 'agent'), PI_CONFIG_DIR: '.omp',
    OMP_PROFILE: '', PI_PROFILE: '', PI_CONFIG_FILES: '', PI_NO_PTY: '1', PI_NO_TITLE: '1',
    BUN_CONFIG_NO_CLEAR_TERMINAL: '1', BUN_CONFIG_NO_ENV: '1' };
}

export async function installProfile(directory: string): Promise<NodeJS.ProcessEnv> {
  const env = launchEnv(directory);
  const agent = env.PI_CODING_AGENT_DIR!;
  await mkdir(agent, { recursive: true, mode: 0o700 });
  await mkdir(join(directory, 'work'), { mode: 0o700 });
  // OMP's plugin namespace search prefers ancestor .omp directories over a Git anchor.
  await mkdir(join(directory, 'work', '.git'), { mode: 0o700 });
  await mkdir(join(directory, 'work', '.omp'), { mode: 0o700 });
  await writeFile(join(agent, 'config.yml'), JSON.stringify(profile), { mode: 0o600 });
  const home = homedir();
  const selectedProfile = process.env.OMP_PROFILE ?? process.env.PI_PROFILE;
  if (selectedProfile && !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(selectedProfile)) throw new HttpError(503, 'Unsupported OMP profile name; configure a normal local profile before drafting');
  const config = process.env.PI_CONFIG_DIR || '.omp';
  const normal = process.env.PI_CODING_AGENT_DIR
    ? resolve(process.env.PI_CODING_AGENT_DIR.replace(/^~\//, `${home}/`))
    : join(home, config, ...(selectedProfile && selectedProfile !== 'default' ? ['profiles', selectedProfile] : []), 'agent');
  let database = join(normal, 'agent.db');
  if (!process.env.PI_CODING_AGENT_DIR && process.env.XDG_DATA_HOME) {
    const xdg = join(process.env.XDG_DATA_HOME, 'omp', ...(selectedProfile && selectedProfile !== 'default' ? ['profiles', selectedProfile] : []));
    try { if ((await lstat(xdg)).isDirectory()) database = join(xdg, 'agent.db'); } catch { /* OMP's unmigrated layout remains the default. */ }
  }
  // Inspect metadata only; never open, copy or return provider credential bytes.
  try {
    const info = await lstat(database);
    if (!info.isFile() || info.isSymbolicLink() || await realpath(database) !== database) throw new HttpError(503, 'OMP local auth database must be a regular non-symlink file');
    await symlink(database, join(agent, 'agent.db'));
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
  }
  return env;
}

export async function checkOmpMajor(executable: string, cwd: string, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    execFile(executable, ['--version'], { cwd, env, timeout: 10000, killSignal: 'SIGKILL', maxBuffer: 4096 }, (error, stdout) => {
      if (error) { reject(new HttpError(503, 'Cannot read the configured OMP version')); return; }
      const version = /^(?:omp\/)?(0|[1-9]\d*)\.\d+\.\d+$/.exec(stdout.trim());
      if (!version) {
        reject(new HttpError(503, 'Unrecognized OMP version output; expected `omp --version` to print MAJOR.MINOR.PATCH'));
        return;
      }
      resolve();
    });
  });
}
export const privateArgs = (directory: string) => ['--mode', 'rpc', '--no-ui', '--no-tools', '--no-extensions', '--no-skills', '--no-rules', '--no-lsp', '--no-pty', '--no-title', '--no-prewalk', '--session-dir', join(directory, 'sessions')];
let discoveries = 0;

export async function discoverExecutionModels(executable: string, requested: string, { allowMissing = false } = {}): Promise<{ models: DraftSnapshot['models']; model: string; thinkingLevels: string[] }> {
  if (discoveries >= MAX_DISCOVERIES) throw new HttpError(429, 'Too many model discovery requests; wait for an existing request to finish');
  discoveries++;
  let directory = ''; let rpc: RpcProcess | undefined; let pid: number | undefined; let expired = false;
  const deadline = setTimeout(() => {
    expired = true;
    if (pid) { try { process.kill(-pid, 'SIGKILL'); } catch { /* Child may already have exited. */ } }
  }, 45000);
  try {
    directory = await mkdtemp(join(tmpdir(), 'omp-model-discovery-'));
    const env = await installProfile(directory);
    const cwd = join(directory, 'work');
    await checkOmpMajor(executable, cwd, env);
    if (expired) throw new Error('Discovery deadline exceeded');
    rpc = await RpcProcess.launch({ executable, env, cwd, args: privateArgs(directory),
      onSpawn: async childPid => { pid = childPid; },
      onStderr: () => {}, onFailure: () => {},
      onFrame: frame => {
        if (['tool_execution_start', 'host_tool_call', 'host_uri_request', 'extension_ui_request', 'prompt_result', 'message_start', 'message_update'].includes(String(frame.type))
          || frame.type === 'notice' && frame.level === 'error') throw new Error('Unexpected work during model discovery');
      },
    });
    rpc.decoder.maxReassembledFrameBytes = Math.min(rpc.decoder.maxReassembledFrameBytes, 1024 * 1024);
    await rpc.command('set_auto_retry', { enabled: false }, 5000);
    await rpc.command('set_cache_warming', { mode: 'off' }, 5000);
    await rpc.command('set_host_tools', { tools: [] }, 5000);
    const data = await rpc.command('get_available_models', {}, 5000);
    if (!Array.isArray(data.models) || !data.models.length || data.models.length > 2000) throw new Error('Model discovery unavailable');
    const models = data.models.map(value => {
      const item = object(value);
      if (typeof item.provider !== 'string' || !item.provider || item.provider.length > 128 || item.provider.includes('/')
        || typeof item.id !== 'string' || !item.id || item.id.length > 256
        || /\p{Cc}/u.test(item.provider + item.id)) throw new Error('Invalid model metadata');
      return { provider: item.provider, id: item.id, name: typeof item.name === 'string' ? item.name.slice(0, 200) : item.id, images: Array.isArray(item.input) && item.input.includes('image') };
    });
    const requestedModel = requested ? models.find(item => `${item.provider}/${item.id}` === requested) : undefined;
    if (requestedModel) await rpc.command('set_model', { provider: requestedModel.provider, modelId: requestedModel.id }, 5000);
    const state = await rpc.command('get_state', {}, 5000);
    if (!Array.isArray(state.dumpTools) || state.dumpTools.length || state.goal) throw new Error('Unexpected discovery capabilities');
    if (expired) throw new Error('Discovery deadline exceeded');
    if (requested && !requestedModel) {
      if (!allowMissing) throw new HttpError(400, 'Selected model is not available from OMP; choose an enumerated provider/model');
      // Keep alternatives available without presenting the discovery process's default as the user's choice.
      return { models, model: '', thinkingLevels: [] };
    }
    const current = object(state.model);
    const selected = models.find(item => item.provider === current.provider && item.id === current.id);
    const model = selected ? `${selected.provider}/${selected.id}` : '';
    if (requested && model !== requested) throw new Error('OMP did not activate the exact requested model');
    if (!model) return { models, model: '', thinkingLevels: [] };
    const supported = await rpc.command('get_available_thinking_levels', {}, 5000);
    if (!Array.isArray(supported.levels) || !supported.levels.length || supported.levels.some(level => typeof level !== 'string' || !level || level.length > 32)) throw new Error('Thinking discovery unavailable');
    if (expired) throw new Error('Discovery deadline exceeded');
    return { models, model, thinkingLevels: [...new Set(supported.levels as string[])] };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(503, 'OMP model discovery failed. Check RPC v2 compatibility and local provider authentication outside this application; no unrestricted fallback was attempted.');
  } finally {
    try {
      if (rpc) await rpc.shutdown();
      if (directory) await rm(directory, { recursive: true, force: true });
    } finally { clearTimeout(deadline); discoveries--; }
  }
}
