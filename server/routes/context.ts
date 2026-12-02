import { access, realpath, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { resolve } from 'node:path';
import type { Runtime, Store } from '../../shared/contracts';
import { within } from '../store';
import { MAX_MARKDOWN } from '../tickets/tickets';
import { HttpError } from '../http/http';

/** One authenticated API request, as the route handlers see it. */
export interface RouteContext {
  store: Store;
  runtime: Runtime;
  request: Request;
  url: URL;
  /** Decoded, safety-checked path segments: `['api', ...]`. */
  segments: string[];
  /** True when a pending batch publication still hides this ticket. */
  inactive(repoId: string, id: string): boolean;
}

export async function body(request: Request): Promise<Record<string, unknown>> {
  if (!request.headers.get('content-type')?.startsWith('application/json')) throw new HttpError(415, 'Use application/json');
  const raw = await limitedBody(request, MAX_MARKDOWN + 8192);
  let value: unknown;
  try { value = JSON.parse(new TextDecoder().decode(raw)); } catch { throw new HttpError(400, 'Malformed JSON'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'Expected a JSON object');
  return value as Record<string, unknown>;
}
export async function limitedBody(request: Request, maximum: number): Promise<Uint8Array<ArrayBuffer>> {
  const declared = Number(request.headers.get('content-length') || 0);
  if (!Number.isFinite(declared) || declared > maximum) throw new HttpError(413, 'Request is too large');
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = []; let size = 0;
  while (true) { const { value, done } = await reader.read(); if (done) break; size += value.length; if (size > maximum) { await reader.cancel(); throw new HttpError(413, 'Request is too large'); } chunks.push(value); }
  const output = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.length; }
  return output;
}
export async function permittedPath(store: Store, requested: string): Promise<string> {
  const path = await realpath(resolve(requested)).catch(() => { throw new HttpError(400, 'Directory does not exist or cannot be accessed'); });
  const roots = await Promise.all(store.settings().roots.map(root => realpath(root).catch(() => null)));
  if (!roots.some(root => root && within(root, path))) throw new HttpError(403, 'Choose a directory inside a permitted root');
  if (within(path, store.dataDir) || within(store.dataDir, path)) throw new HttpError(400, 'Application data must remain outside registered repositories');
  if (!(await stat(path)).isDirectory()) throw new HttpError(400, 'Choose a directory');
  await access(path, constants.R_OK | constants.W_OK | constants.X_OK);
  return path;
}
