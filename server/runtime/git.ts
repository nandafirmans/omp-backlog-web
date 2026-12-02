import { spawn } from 'node:child_process';
import type { Repo } from '../../shared/contracts';
import { errorMessage } from '../../shared/errors';
import { redact } from './state';

export async function command(cwd: string, args: string[]): Promise<string> {
  const child = spawn('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
  const gate = Promise.withResolvers<string>();
  let stdout = '';
  let stderr = '';
  let overflow = false;
  const timer = setTimeout(() => { overflow = true; child.kill('SIGKILL'); }, 15_000);
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (part: string) => { if (stdout.length + part.length <= 4_000_000) stdout += part; else { overflow = true; child.kill('SIGKILL'); } });
  child.stderr.on('data', (part: string) => { stderr = (stderr + part).slice(-8_000); });
  child.once('error', gate.reject);
  child.once('close', (code) => {
    clearTimeout(timer);
    if (overflow) gate.reject(new Error('Git inspection exceeded its time or output limit'));
    else if (code !== 0) gate.reject(new Error(`Git inspection failed: ${redact(stderr)}`));
    else gate.resolve(stdout);
  });
  return gate.promise;
}

export function changedPaths(status: string) {
  const records = status.split('\0');
  const files: string[] = [];
  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    if (!record) continue;
    const path = record.slice(3);
    if (path !== '.omp-backlog' && !path.startsWith('.omp-backlog/')) files.push(path);
    if (record[0] === 'R' || record[0] === 'C' || record[1] === 'R' || record[1] === 'C') {
      const original = records[++i];
      if (original && !original.startsWith('.omp-backlog/')) files.push(original);
    }
  }
  return files;
}

export async function inspectWorkspaceHandoff(repo: Repo, runId: string | null = null): Promise<Repo['handoff']> {
  if (!repo.git) return;
  let files: string[] = [];
  let reason: string;
  try {
    files = changedPaths(await command(repo.path, ['--no-optional-locks', 'status', '--porcelain=v1', '-z', '--untracked-files=all']));
    if (!files.length) return;
    reason = 'Git changes require operator review. Preserve the work; use an explicitly confirmed Review & commit action or reconcile in your terminal. Done does not clean the working tree.';
  } catch (error) {
    reason = `Git safety inspection unavailable: ${redact(errorMessage(error))}. Restore repository access and Git before rechecking.`;
  }
  return { id: crypto.randomUUID(), runId, detected: Date.now(), files, reason };
}
