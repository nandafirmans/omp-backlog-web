import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Repo, Run, Status, Ticket } from '../../shared/contracts';
import { isClaimed } from '../../shared/contracts';
import { accountedTokens, object } from './rpc';
import { RunConversation, settleConversation, transcriptValue } from './transcript';
import { recoveryCategory } from './recovery';
import { captureLeftover } from '../autonomy/autonomy';
import { assertWorkspaceIdentity } from '../workspace/workspace-identity';
import { groupMembers } from './process-identity';
import { errorMessage } from '../../shared/errors';
import type { Execution, RuntimeState } from './state';
import { privateDir, redact } from './state';
import { command, changedPaths, inspectWorkspaceHandoff } from './git';

const TRANSCRIPT_LIMIT = 192_000;

export type Executions = ReturnType<typeof createExecutions>;

/** The live-execution registry: ownership, persistence, transcript, and stopping owned child work. */
export function createExecutions(runtime: RuntimeState) {
  const { store, executions } = runtime;

  function owns(execution: Execution) { return executions.get(execution.run.id) === execution; }
  function executionFor(run: Run, repo: Repo, ticket: Ticket) {
    const initialized = Promise.withResolvers<void>();
    const execution: Execution = { run, repo, ticket, rpc: null, result: null, setup: true, initialized: initialized.promise, initializedResolve: initialized.resolve, stopping: null, settling: false, failed: null, conversation: new RunConversation(run), poll: undefined, polling: false, deadline: undefined, hostWork: Promise.resolve(), abort: new AbortController(), phaseWork: null };
    executions.set(run.id, execution);
    return execution;
  }

  function persist(execution: Execution) {
    if (owns(execution)) store.save('runs', execution.run);
  }

  function updateTicket(run: Run, status: Status, error: string | null = null) {
    const ticket = store.get('tickets', `${run.repoId}/${run.ticketId}`);
    if (ticket?.runId !== run.id) return;
    if (ticket.revision === run.revision || isClaimed(status)) store.save('tickets', { ...ticket, status, error });
    else store.save('tickets', { ...ticket, status: 'draft', approvedRevision: null, error: null });
  }

  function transcript(execution: Execution, text: string) {
    const safe = transcriptValue(text);
    execution.run.transcript = (execution.run.transcript + safe).slice(-TRANSCRIPT_LIMIT);
    persist(execution);
    void appendFile(join(privateDir(store, execution.run.id), 'transcript.log'), safe, { mode: 0o600 }).catch((error: unknown) => {
      fail(execution, `Could not persist transcript: ${errorMessage(error)}`);
    });
  }

  async function captureChanges(execution: Execution, requireHandoff: boolean) {
    if (!execution.repo.git) {
      execution.run.changedFiles = 'Git change tracking unavailable: this workspace is not a Git repository.';
      return;
    }
    if (!execution.run.workspace) throw new Error('Workspace ownership identity is unavailable');
    await assertWorkspaceIdentity(execution.repo, execution.run.workspace);
    const status = await command(execution.repo.path, ['--no-optional-locks', 'status', '--porcelain=v1', '-z', '--untracked-files=all']);
    const paths = changedPaths(status);
    if (requireHandoff && paths.length) {
      const current = store.get('repos', execution.repo.id);
      if (current) store.save('repos', { ...current, handoff: { id: crypto.randomUUID(), runId: execution.run.id, detected: Date.now(), files: paths, reason: 'Run left Git changes. Review evidence and use an explicitly confirmed operator commit or terminal reconciliation before starting another ticket. Human Done does not clear this gate.' } });
    }
    const stat = await command(execution.repo.path, ['diff', '--stat', '--', '.', ':!.omp-backlog']);
    const staged = await command(execution.repo.path, ['diff', '--cached', '--stat', '--', '.', ':!.omp-backlog']);
    execution.run.changedFiles = [paths.length ? paths.map((path) => JSON.stringify(path)).join('\n') : 'No changed files observed.', stat, staged && `Staged changes:\n${staged}`].filter(Boolean).join('\n');
  }

  /** Remember exactly what an unpublished Autonomous run left, so Retry can continue only on untouched leftovers. */
  async function snapshotLeftover(run: Run, repo: Repo) {
    if (!run.lifecycle || run.lifecycle.publication || !repo.git) return;
    // No snapshot just means Retry cannot continue; the operator gate still applies.
    run.lifecycle.leftover = await captureLeftover(store, repo, run.lifecycle.baseline).catch(() => undefined);
  }

  async function processGone(run: Run) {
    if (!run.pid) return true;
    return (await groupMembers(run.pid)).length === 0;
  }

  async function stop(execution: Execution, status: Status, error: string | null = null): Promise<void> {
    if (!owns(execution)) return;
    if (execution.stopping) return execution.stopping;
    if (error) error = redact(error);
    execution.stopping = (async () => {
      execution.abort.abort();
      clearInterval(execution.poll);
      clearTimeout(execution.deadline);
      execution.run.status = 'stopping';
      if (execution.run.progress) execution.run.progress.phase = 'Stopping owned work';
      execution.run.dialog = null;
      execution.run.error = error;
      updateTicket(execution.run, 'stopping');
      persist(execution);
      try {
        await execution.initialized;
        await execution.phaseWork?.catch(() => {});
        await execution.hostWork;
        if (execution.rpc) {
          if (execution.run.lifecycle && ['implementing', 'correcting', 'recovering', 'verifying'].includes(execution.run.lifecycle.phase)) {
          await execution.rpc.finalSessionStats().then(stats => {
              const tokens = object(stats.tokens);
              const total = accountedTokens(tokens);
            if (Object.keys(tokens).length && Number.isFinite(total) && total >= 0) {
              execution.run.lifecycle!.authorTokens = Math.max(execution.run.lifecycle!.authorTokens, total);
              if (execution.run.progress) execution.run.progress.tokens = { total: execution.run.lifecycle!.authorTokens + (execution.run.lifecycle!.reviewerTokens ?? 0), sampled: Date.now(), basis: 'Cumulative OMP author session plus independent reviewer sessions' };
            }
            }).catch(() => {});
          }
          if (!execution.run.lifecycle) await execution.rpc.command('goal', { op: 'pause' }, 3_000).catch(() => {});
          await execution.rpc.command('abort', {}, 5_000).catch(() => {});
          const code = await execution.rpc.shutdown();
          if (status === 'needs_review' && code !== 0) {
            status = 'failed';
            error = `OMP exited with ${code ?? 'a signal'} after submitting evidence`;
          }
        }
        if (!await processGone(execution.run)) throw new Error('OMP child work still exists; resolve surviving process group before scheduling another ticket');
        if (status === 'needs_review' && execution.failed) { status = 'failed'; error = execution.failed; }
        if (status !== 'paused' && status !== 'done') await snapshotLeftover(execution.run, execution.repo);
        await captureChanges(execution, status !== 'paused').catch((cause: unknown) => {
          execution.run.changedFiles = `Could not inspect final changes: ${errorMessage(cause)}`;
          const current = store.get('repos', execution.repo.id);
          if (current?.git) store.save('repos', { ...current, handoff: { id: crypto.randomUUID(), runId: execution.run.id, detected: Date.now(), files: [], reason: 'Final Git inspection failed. Restore Git/repository access and explicitly recheck workspace before new work.' } });
          if (status === 'needs_review') { status = 'failed'; error = execution.run.changedFiles; }
        });
        if (status === 'done' && execution.run.lifecycle?.publication && store.get('repos', execution.repo.id)?.handoff?.continueTicketId === execution.run.ticketId) {
          // Host publication of the continued leftovers is the reviewed commit; recheck like Review & commit does.
          const handoff = await inspectWorkspaceHandoff(execution.repo, execution.run.id);
          const current = store.get('repos', execution.repo.id);
          if (current) store.save('repos', { ...current, handoff });
        }
        for (const entry of execution.run.conversation ?? []) if (entry.kind === 'agent' && entry.state === 'running') transcript(execution, `\nAgent: ${entry.text}\n`);
        const stderr = execution.conversation.text('system', 'stderr');
        if (stderr) transcript(execution, stderr);
        settleConversation(execution.run);
        for (const record of execution.run.lifecycle?.recoveryHistory ?? []) {
          if (!['observed', 'authorized', 'dispatched', 'paused'].includes(record.state)) continue;
          record.state = status === 'paused' ? 'paused' : status === 'done' ? 'recovered' : 'needs_assistance';
          if (error && status !== 'paused' && recoveryCategory(error) !== 'unknown') record.category = recoveryCategory(error);
          record.tokensAfter = execution.run.lifecycle!.authorTokens + (execution.run.lifecycle!.reviewerTokens ?? 0);
          if (status !== 'paused') record.finished = Date.now();
        }
        if (execution.run.lifecycle && status !== 'done' && status !== 'paused') {
          execution.run.lifecycle.phase = 'assistance';
          execution.run.lifecycle.exception = error || execution.run.blocker || 'Autonomous lifecycle stopped before publication; review partial evidence and reconcile before retry';
        }
        if (error) execution.conversation.add('system', error, 'error');
        execution.run.status = status;
        if (execution.run.progress) execution.run.progress.phase = status === 'paused' ? 'Paused; execution slot retained' : 'Owned child work stopped';
        execution.run.error = error ? redact(error) : null;
        execution.run.pid = null;
        execution.run.finished = status === 'paused' ? null : Date.now();
        store.transaction(() => { store.save('runs', execution.run); updateTicket(execution.run, status); });
        if (owns(execution)) executions.delete(execution.run.id);
        store.notify();
        runtime.wake();
      } catch (cause) {
        execution.run.error = redact(`${error ? `${error}; ` : ''}${errorMessage(cause)}`);
        persist(execution);
        execution.stopping = null;
        // Keep the claim in Stopping. Unknown child liveness must never release a slot.
      }
    })();
    return execution.stopping;
  }

  function fail(execution: Execution, error: string) {
    if (!owns(execution)) return;
    if (!execution.failed) execution.conversation.add('system', error, 'error');
    execution.failed ??= redact(error);
    if (!execution.setup && !execution.stopping) void stop(execution, 'failed', execution.failed);
  }

  return { owns, executionFor, persist, updateTicket, transcript, snapshotLeftover, processGone, stop, fail };
}
