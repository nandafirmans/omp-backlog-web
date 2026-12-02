import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Repo, Ticket } from '../../shared/contracts';
import { settleConversation } from './transcript';
import { assertWorkspaceIdentity, claimedWorkspaceConflict } from '../workspace/workspace-identity';
import { workspaceOperation } from '../workspace/workspace-commit';
import { formAnswer } from '../../shared/form-dialog';
import { errorMessage } from '../../shared/errors';
import type { RuntimeState } from './state';
import { privateDir, redact } from './state';
import { inspectWorkspaceHandoff } from './git';
import type { Executions } from './execution';
import type { Lifecycle } from './lifecycle';
import type { Session } from './session';

/** Operator controls on a run: pause, resume, cancel, compact, and answering an agent dialog. */
export function createControls(runtime: RuntimeState, exec: Executions, lifecycle: Lifecycle, session: Session) {
  const { store, executions, controls } = runtime;
  const { owns, executionFor, persist, updateTicket, snapshotLeftover, processGone, stop, fail } = exec;
  const { recoverBlockedEngineering, recoverIncompleteVerification, autonomous } = lifecycle;
  const { launch, settled } = session;

  /** Ask OMP to compact now. OMP pauses the live turn, compacts, then continues; the host nudges only if it did not. */
  function compactNow(runId: string) {
    const execution = executions.get(runId);
    if (!execution || !owns(execution) || execution.run.status !== 'running' || !execution.rpc) throw new Error('Only an owned running ticket can be compacted');
    if (execution.setup || execution.stopping || execution.settling || execution.phaseWork) throw new Error('The run is starting, settling or stopping; try again shortly');
    if (execution.run.lifecycle && execution.run.lifecycle.phase !== 'implementing') throw new Error('Autonomous verification, review or publication is in progress; compaction is available while implementing');
    if (execution.run.dialog) throw new Error('Answer the pending question before compacting');
    if (execution.compacting || execution.run.progress?.compaction?.active) throw new Error('Compaction is already in progress');
    const rpc = execution.rpc;
    execution.compacting = true;
    void (async () => {
      try {
        await rpc.command('compact', {}, 10 * 60_000);
      } catch (error) {
        if (owns(execution) && !execution.stopping && execution.run.progress) {
          execution.run.progress.compaction = { ...execution.run.progress.compaction, active: false, sampled: Date.now(), lastEvent: `Requested OMP compaction failed: ${redact(errorMessage(error)).slice(0, 1000)}` };
          persist(execution);
        }
      } finally {
        execution.compacting = false;
      }
      if (!owns(execution) || execution.stopping || execution.failed || execution.rpc !== rpc) return;
      try {
        const state = await rpc.command('get_state');
        if (state.isSettled !== true || state.hasPendingAsyncWork === true) return;
        if (execution.result) { void settled(execution); return; }
        await rpc.command('prompt', { message: `Context was compacted at the operator's request. Continue ticket ${execution.ticket.id} at revision ${execution.run.revision} from where you left off, within the same rules. Submit backlog_result when the ticket is complete or blocked.` });
      } catch (error) { fail(execution, errorMessage(error)); }
    })();
  }

  async function control(runId: string, action: 'pause' | 'resume' | 'cancel' | 'compact') {
    if (runtime.closed) throw new Error('Runtime is closed');
    if (action === 'compact') { compactNow(runId); return; }
    if (controls.has(runId)) throw new Error('Another control already owns this run');
    const completed = Promise.withResolvers<void>();
    controls.set(runId, completed.promise);
    try {
      const run = store.get('runs', runId);
      if (!run) throw new Error('Run not found');
      const owned = executions.get(runId);
      const cancellation = 'Operator canceled this run. Partial work and evidence were preserved; no rollback, retry or replay was performed.';
      if (action === 'pause' || action === 'cancel' && run.status === 'running') {
        if (!owned || owned.run.status !== 'running' || run.status !== 'running') throw new Error('Only an owned running ticket can be paused or canceled');
        await stop(owned, action === 'pause' ? 'paused' : 'interrupted', action === 'cancel' ? cancellation : null);
        return;
      }
      if (run.status !== 'paused' || run.pid || owned) throw new Error('Only an observed stopped, paused run can be resumed or canceled');
      const repo = store.get('repos', run.repoId);
      if (action === 'cancel') {
        run.status = 'stopping'; run.dialog = null; run.error = cancellation;
        store.transaction(() => { store.save('runs', run); updateTicket(run, 'stopping'); });
        store.notify();
        if (!await processGone(run)) throw new Error('Owned child work still exists; cancellation cannot release its claim');
        if (repo?.git) {
          let handoff: Repo['handoff'];
          try {
            if (!run.workspace) throw new Error('Legacy workspace identity is unavailable');
            await assertWorkspaceIdentity(repo, run.workspace);
            await snapshotLeftover(run, repo);
            handoff = await inspectWorkspaceHandoff(repo, run.id);
          } catch (error) {
            handoff = { id: crypto.randomUUID(), runId: run.id, detected: Date.now(), files: [], reason: `Canceled workspace requires explicit reconciliation: ${redact(errorMessage(error))}` };
          }
          const current = store.get('repos', repo.id);
          if (current && handoff) store.save('repos', { ...current, handoff });
        }
        settleConversation(run);
        run.status = 'interrupted'; run.finished = Date.now();
        if (run.progress) run.progress.phase = 'Owned child work stopped';
        if (run.lifecycle) { run.lifecycle.phase = 'assistance'; run.lifecycle.exception = cancellation; }
        store.transaction(() => { store.save('runs', run); updateTicket(run, 'interrupted'); });
        store.notify(); runtime.wake();
        return;
      }
      if (!repo) throw new Error('Repository no longer exists');
      if (run.lifecycle && !run.workspace) throw new Error('Autonomous continuation requires its original admitted workspace identity; reconcile partial work and explicitly retry as a new attempt');
      if (run.lifecycle?.recoveryHistory?.some(record => record.source === 'author_blocked' && record.ordinal === 0 && record.state === 'paused'
        && run.lifecycle!.verification.some(receipt => receipt.id === record.hostVerificationId && receipt.outcome === 'blocked'))) {
        throw new Error('Interrupted blocker verification requires reconciliation and an explicit reviewed retry; no uncertain command was replayed');
      }
      const ticket = JSON.parse(await readFile(join(privateDir(store, run.id), 'ticket.json'), 'utf8')) as Ticket;
      const paused = store.get('runs', runId);
      if (runtime.closed || paused?.status !== 'paused' || paused.pid || executions.has(runId)) throw new Error('Paused execution ownership changed before resume');
      const execution = await workspaceOperation(store, repo.id, async observedWorkspace => {
        const workspace = run.workspace ?? observedWorkspace;
        await assertWorkspaceIdentity(repo, workspace);
        return store.transaction(() => {
          const current = store.get('runs', runId);
          const currentRepo = store.get('repos', repo.id);
          if (runtime.closed || !current || current.status !== 'paused' || current.pid || executions.has(runId) || !currentRepo || currentRepo.path !== repo.path || currentRepo.git !== repo.git) throw new Error('Paused execution ownership changed before resume');
          if (claimedWorkspaceConflict(store, currentRepo, workspace, runId)) throw new Error('Another run owns this workspace');
          current.workspace = workspace;
          current.status = 'running'; current.finished = null; current.error = null;
          store.save('runs', current); updateTicket(current, 'running');
          return executionFor(current, currentRepo, ticket);
        });
      });
      controls.delete(runId);
      completed.resolve();
      store.notify();
      const pendingObservation = execution.run.lifecycle?.recoveryHistory?.find(record => record.state === 'paused' && record.ordinal === 0 && ['author_blocked', 'incomplete_verification'].includes(record.source));
      if (execution.run.lifecycle && (pendingObservation || ['verifying', 'reviewing', 'publishing'].includes(execution.run.lifecycle.phase))) {
        execution.setup = false; execution.initializedResolve(); execution.settling = true;
        execution.deadline = setTimeout(() => { void stop(execution, 'failed', 'Whole-attempt execution deadline exhausted'); }, Math.max(1, (execution.run.progress?.deadline ?? execution.run.started) - Date.now()));
        if (pendingObservation) pendingObservation.state = 'observed';
        execution.phaseWork = pendingObservation
          ? pendingObservation.source === 'author_blocked' ? recoverBlockedEngineering(execution, pendingObservation) : recoverIncompleteVerification(execution)
          : autonomous(execution, true);
        try {
          const complete = await execution.phaseWork;
          execution.phaseWork = null;
          if (complete && !execution.stopping) await stop(execution, 'done');
        } catch (error) { fail(execution, errorMessage(error)); }
        finally { execution.settling = false; }
        return;
      }
      await launch(execution.run, execution.repo, ticket, true, execution).catch(error => fail(execution, errorMessage(error)));
    } finally {
      if (controls.get(runId) === completed.promise) controls.delete(runId);
      completed.resolve();
    }
  }

  async function answer(runId: string, response: Record<string, unknown>) {
    const execution = executions.get(runId);
    const dialog = execution?.run.dialog;
    if (!execution || execution.run.id !== runId || !execution.rpc || !dialog || execution.stopping) throw new Error('No active dialog for this run');
    if (response.id !== dialog.id) throw new Error('Dialog changed; refresh before answering');
    const frame: Record<string, unknown> = { type: 'extension_ui_response', id: dialog.id };
    if (response.cancelled === true) frame.cancelled = true;
    else if (dialog.method === 'confirm' && typeof response.confirmed === 'boolean') frame.confirmed = response.confirmed;
    else if (['select', 'input', 'editor'].includes(dialog.method) && typeof response.value === 'string') {
      if (response.value.length > 64_000) throw new Error('Dialog answer too large');
      if (dialog.method === 'select' && (!Array.isArray(dialog.options) || !dialog.options.includes(response.value))) throw new Error('Select an offered option');
      frame.value = response.value;
    } else if (dialog.method === 'form' && dialog.form) frame.data = formAnswer(dialog.form, response.data);
    else throw new Error('Answer shape does not match this dialog');
    execution.rpc.send(frame);
    execution.run.dialog = null;
    if (execution.run.progress) execution.run.progress.phase = 'Answer sent; continuation not yet verified';
    persist(execution);
  }

  return { control, answer };
}
