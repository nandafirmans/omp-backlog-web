import { readdir, realpath, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Repo, Settings } from '../../shared/contracts';
import { THINKING_LEVELS } from '../../shared/contracts';
import { within } from '../store';
import { reconcileTickets } from '../tickets/tickets';
import { HttpError, json, string } from '../http/http';
import { discoverExecutionModels } from '../runtime/omp-profile';
import { checkClaude } from '../claude/engine';
import type { RouteContext } from './context';
import { body, permittedPath } from './context';

function claudePath(value: unknown): string {
  const path = string(value, 'claudeExecutable', 4096).trim();
  if (!path || path.includes('\0')) throw new HttpError(400, 'Set a Claude Code path or command');
  return path;
}

/** Folder browsing, repository registration and global settings. Resolves undefined when no route here matches. */
export async function settingsRoutes(ctx: RouteContext): Promise<Response | undefined> {
  const { store, runtime, request, url } = ctx;
  if (url.pathname === '/api/folders' && request.method === 'GET') {
    const requested = url.searchParams.get('path');
    if (!requested) return json({ path: '', parent: null, directories: store.settings().roots });
    const path = await permittedPath(store, requested);
    const entries = await readdir(path, { withFileTypes: true });
    const directories: string[] = [];
    for (const entry of entries) { if (!entry.isDirectory() && !entry.isSymbolicLink()) continue; try { const child = await permittedPath(store, join(path, entry.name)); directories.push(child); } catch { /* Outside roots or private data. */ } }
    let parent: string | null = null;
    if (dirname(path) !== path) { try { parent = await permittedPath(store, dirname(path)); } catch { /* At permitted root. */ } }
    return json({ path, parent, directories: [...new Set(directories)].sort() });
  }
  if (url.pathname === '/api/repos' && request.method === 'POST') {
    const input = await body(request);
    let path = await permittedPath(store, string(input.path, 'path'));
    const gitResult = Bun.spawn(['git', '-C', path, 'rev-parse', '--show-toplevel'], { stdin: 'ignore', stdout: 'pipe', stderr: 'ignore', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, timeout: 10_000 });
    const output = (await new Response(gitResult.stdout).text()).trim();
    const git = await gitResult.exited === 0;
    // A killed probe is unknown, not "not a Git repository"; never register it with the wrong mode.
    if (gitResult.signalCode) throw new HttpError(504, 'Git inspection timed out; check the directory and try again');
    if (git) path = await permittedPath(store, output);
    if (store.list('repos').some(repo => repo.path === path)) throw new HttpError(409, 'This canonical repository is already registered');
    const repo: Repo = { id: randomUUID(), name: basename(path), path, git, mode: 'paused', lastStarted: 0 };
    store.save('repos', repo); await reconcileTickets(store, true); runtime.wake(); return json(repo, 201);
  }
  if (url.pathname === '/api/settings/models' && request.method === 'POST') {
    const input = await body(request);
    if (Object.keys(input).some(key => !['executable', 'model'].includes(key))) throw new HttpError(400, 'Unknown model discovery field');
    const executable = string(input.executable, 'executable', 4096).trim();
    const model = string(input.model, 'model', 512);
    if (!executable || executable.includes('\0')) throw new HttpError(400, 'Set an OMP executable path or command');
    if (model && (!/^[^/]+\/.+$/u.test(model) || /\p{Cc}/u.test(model))) throw new HttpError(400, 'Choose an exact provider/model');
    return json(await discoverExecutionModels(executable, model, { allowMissing: true }));
  }
  if (url.pathname === '/api/settings/claude' && request.method === 'POST') {
    const input = await body(request);
    if (Object.keys(input).some(key => key !== 'executable')) throw new HttpError(400, 'Unknown Claude Code field');
    return json({ version: await checkClaude(claudePath(input.executable)) });
  }
  if (url.pathname === '/api/settings' && request.method === 'PATCH') {
    const input = await body(request); const settings = store.settings();
    if (Object.keys(input).some(key => !['executable', 'chatEngine', 'claudeExecutable', 'engineeringMode', 'model', 'thinking', 'roots', 'timeLimitMinutes', 'tokenBudget', 'maxConcurrentTickets', 'paused'].includes(key))) throw new HttpError(400, 'Unknown setting');
    if (input.engineeringMode !== undefined) {
      if (input.engineeringMode !== 'standard' && input.engineeringMode !== 'pstack') throw new HttpError(400, 'Invalid engineering mode');
      settings.engineeringMode = input.engineeringMode;
    }
    if (input.executable !== undefined) { settings.executable = string(input.executable, 'executable', 4096).trim(); if (!settings.executable || settings.executable.includes('\0')) throw new HttpError(400, 'Set an OMP executable path or command'); }
    if (input.chatEngine !== undefined) {
      if (input.chatEngine !== 'omp' && input.chatEngine !== 'claude') throw new HttpError(400, 'Invalid chat engine');
      settings.chatEngine = input.chatEngine;
    }
    if (input.claudeExecutable !== undefined) settings.claudeExecutable = claudePath(input.claudeExecutable);
    if (input.model !== undefined) {
      settings.model = string(input.model, 'model', 512);
      if (settings.model && (!/^[^/]+\/.+$/u.test(settings.model) || /\p{Cc}/u.test(settings.model))) throw new HttpError(400, 'Choose an exact provider/model');
    }
    if (input.thinking !== undefined) {
      const thinking = string(input.thinking, 'thinking', 32);
      if (thinking && !THINKING_LEVELS.some(level => level === thinking)) throw new HttpError(400, 'Invalid thinking level');
      settings.thinking = thinking;
    }
    for (const key of ['timeLimitMinutes', 'tokenBudget'] as const) { if (input[key] !== undefined) { const value = input[key]; if (key === 'tokenBudget' && value === null) { settings.tokenBudget = null; continue; } const max = key === 'timeLimitMinutes' ? 1440 : 10000000; if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > max) throw new HttpError(400, `Invalid ${key}`); settings[key] = value; } }
    if (input.maxConcurrentTickets !== undefined) { const value = input.maxConcurrentTickets; if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 4) throw new HttpError(400, 'Invalid maxConcurrentTickets'); settings.maxConcurrentTickets = value; }
    if (input.paused !== undefined) { if (typeof input.paused !== 'boolean') throw new HttpError(400, 'paused must be boolean'); settings.paused = input.paused; }
    if (input.roots !== undefined) {
      if (!Array.isArray(input.roots) || !input.roots.length || input.roots.length > 20) throw new HttpError(400, 'Provide 1–20 permitted roots');
      const roots: string[] = [];
      for (const value of input.roots) { const root = await realpath(string(value, 'root', 4096)); if (!(await stat(root)).isDirectory() || within(root, store.dataDir) || within(store.dataDir, root)) throw new HttpError(400, 'Roots must be directories and cannot contain private application data'); roots.push(root); }
      settings.roots = [...new Set(roots)];
    }
    store.setSettings(settings satisfies Settings); runtime.wake(); return json(settings);
  }
  return undefined;
}
