import { watch } from 'node:fs';
import type { FSWatcher } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Repo, Run, Store, Ticket } from '../../shared/contracts';
import { isClaimed, runEngineeringMode } from '../../shared/contracts';
import { batchInactive, reconcileTickets } from '../tickets/tickets';
import { object } from './rpc';
import { settleConversation } from './transcript';
import { recoveryContext } from './recovery';
import { resolveRunConfiguration } from './run-config';
import { captureBaseline, captureLeftover, recipeIdentity, reconcilePublication } from '../autonomy/autonomy';
import { assertWorkspaceIdentity, claimedWorkspaceConflict } from '../workspace/workspace-identity';
import { workspaceOperation } from '../workspace/workspace-commit';
import { groupMembers, processInfo } from './process-identity';
import { runSummaries } from '../store';
import { errorMessage } from '../../shared/errors';
import type { RuntimeState } from './state';
import { key, privateDir, redact } from './state';
import { inspectWorkspaceHandoff } from './git';
import type { Executions } from './execution';
import type { Lifecycle } from './lifecycle';
import type { Session } from './session';
import { assertAutonomyAuthority } from './lifecycle';

const QUIET_MS = 1_000;

export function eligible(store: Store, repo: Repo, ticket: Ticket) {
  if (ticket.creationHold || batchInactive(store, repo.path, ticket.id)) return false;
  // Request changes / Retry lets only the ticket whose run left the changes continue on them; everything else stays gated.
  const continuing = !!repo.handoff && repo.handoff.continueTicketId === ticket.id;
  if (repo.mode === 'paused' || (repo.handoff && !continuing) || ticket.removed || ticket.error || ticket.criteria.length === 0) return false;
  if (ticket.status !== 'ready' && ticket.status !== 'draft') return false;
  if (repo.mode === 'approved' && ticket.approvedRevision !== ticket.revision) return false;
  // Completed/failed/blocked work is never blindly replayed because a file changed.
  if (ticket.status === 'draft' && runSummaries(store).some((run) => run.repoId === repo.id && run.ticketId === ticket.id)) return false;
  return ticket.dependencies.every((id) => {
    const dependency = store.get('tickets', `${repo.id}/${id}`);
    return dependency && !batchInactive(store, repo.path, id) && !dependency.removed && !dependency.error && dependency.status === 'done';
  });
}

/** Admission: crash recovery of claimed runs, backlog watching, and the debounced scheduling cycle. */
export function createScheduler(runtime: RuntimeState, exec: Executions, lifecycle: Lifecycle, session: Session) {
  const { store, executions, controls } = runtime;
  const { executionFor, updateTicket, processGone, stop, fail } = exec;
  const { guard } = lifecycle;
  const { launch } = session;
  const watchers = new Map<string, FSWatcher>();
  const stable = new Map<string, { revision: string; since: number }>();
  let queued = false;
  let pumping: Promise<void> | null = null;
  let debounce: NodeJS.Timeout | undefined;
  let lastError = '';

  function hasCapacity() {
    const configured = store.settings().maxConcurrentTickets;
    const capacity = Number.isInteger(configured) && configured >= 1 && configured <= 4 ? configured : 1;
    let claimed = 0;
    for (const run of runSummaries(store)) if (isClaimed(run.status)) claimed++;
    return claimed < capacity;
  }

  /** Original baseline for an Autonomous Retry on its own leftovers, or undefined after recording why it cannot continue. */
  async function continuedBaseline(repo: Repo, handoff: NonNullable<Repo['handoff']>, ticketId: string) {
    const source = handoff.runId ? store.get('runs', handoff.runId) : undefined;
    const life = source?.ticketId === ticketId ? source.lifecycle : undefined;
    let refusal = 'the failed run left no Autonomous snapshot of its files';
    if (life?.leftover && !life.publication) {
      try {
        const leftover = await captureLeftover(store, repo, life.baseline);
        if (leftover.tree === life.leftover.tree) return { baseline: life.baseline, leftover };
        refusal = 'files changed after the failed run stopped';
      } catch (error) { refusal = errorMessage(error); }
    }
    const current = store.get('repos', repo.id);
    if (current?.handoff?.id === handoff.id) store.save('repos', { ...current, handoff: { ...current.handoff, continueTicketId: undefined, reason: `Retry cannot continue on the leftover files: ${redact(refusal)}. Use Review & commit to keep them or Discard selected to drop them, then recheck.` } });
    return undefined;
  }

  async function recover() {
    for (const summary of runSummaries(store)) {
      if (!isClaimed(summary.status) || executions.has(summary.id) || controls.has(summary.id)) continue;
      const run = store.get('runs', summary.id);
      if (!run) continue;
      if (run.status === 'paused' && !run.pid) continue;
      let uncertain: string | null = null;
      if (run.pid) {
        try {
          const saved = object(JSON.parse(await readFile(join(privateDir(store, run.id), 'identity.json'), 'utf8')));
          if (saved.pid !== run.pid || typeof saved.start !== 'string' || !/^\d+$/.test(saved.start)
            || typeof saved.boot !== 'string' || !/^[a-f0-9-]{36}$/.test(saved.boot)) throw new Error('Persisted process identity is invalid');
          const boot = (await readFile('/proc/sys/kernel/random/boot_id', 'utf8')).trim();
          if (saved.boot === boot) {
            const current = await processInfo(run.pid);
            const members = await groupMembers(run.pid);
            if (members.length) {
              if (saved.pid === run.pid && current?.start === saved.start && current.group === run.pid) {
                // Identity matched exactly. Do not attach or replay work; stop the surviving group.
                process.kill(-run.pid, 'SIGTERM');
                uncertain = 'Surviving OMP process signalled; waiting for observed process-group exit before recovery review';
              } else {
                uncertain = 'Uncertain surviving process-group identity. Inspect and stop the original OMP child work manually; no unrelated PID was signalled';
              }
            }
          }
        } catch (error) {
          if (!await processGone(run)) uncertain = `Cannot prove surviving OMP identity: ${errorMessage(error)}. Inspect original child work manually`;
        }
      }
      if (uncertain) {
        run.status = 'stopping'; run.error = uncertain; run.dialog = null;
            if (run.lifecycle) {
              run.lifecycle.phase = 'assistance'; run.lifecycle.exception = uncertain;
              for (const record of run.lifecycle.recoveryHistory ?? []) if (['observed', 'authorized', 'dispatched', 'paused'].includes(record.state)) { record.state = 'needs_assistance'; record.finished = Date.now(); }
            }
        store.save('runs', run); updateTicket(run, 'stopping');
      } else {
        const publicationRepo = store.get('repos', run.repoId);
        if (run.lifecycle?.publication && publicationRepo) {
          try {
            await reconcileTickets(store, true);
            const reconciled = await reconcilePublication(store, publicationRepo, run, () => assertAutonomyAuthority(store, { ...run, status: 'running' }));
            if (reconciled) {
              run.lifecycle.phase = 'complete';
              run.status = 'done'; run.error = null; run.pid = null; run.finished = Date.now(); run.dialog = null;
              settleConversation(run);
              store.save('runs', run); updateTicket(run, 'done'); store.notify();
              continue;
            }
          } catch (error) { run.lifecycle.exception = `Publication reconciliation requires assistance: ${redact(errorMessage(error))}`; }
        }
        run.status = 'interrupted'; run.error = 'Backend or process interrupted this run. Review partial changes and explicitly retry; no actions were replayed.';
        if (run.lifecycle) {
          run.lifecycle.phase = 'assistance';
            for (const record of run.lifecycle.recoveryHistory ?? []) {
              if (['observed', 'authorized', 'dispatched', 'paused'].includes(record.state)) { record.state = 'needs_assistance'; record.finished = Date.now(); record.tokensAfter = run.lifecycle.authorTokens + (run.lifecycle.reviewerTokens ?? 0); }
            }
          run.lifecycle.exception ||= run.error;
        }
        settleConversation(run);
        run.pid = null; run.finished = Date.now(); run.dialog = null;
        const repo = store.get('repos', run.repoId);
        if (repo && !repo.handoff) {
          const handoff = await inspectWorkspaceHandoff(repo, run.id);
          const current = store.get('repos', repo.id);
          if (handoff && current) store.save('repos', { ...current, handoff });
        }
        store.save('runs', run); updateTicket(run, 'interrupted');
      }
      store.notify();
    }
  }

  function syncWatchers() {
    const repos = store.list('repos');
    for (const [id, watcher] of watchers) if (!repos.some((repo) => repo.id === id)) { watcher.close(); watchers.delete(id); }
    for (const repo of repos) {
      if (watchers.has(repo.id)) continue;
      try {
        const watcher = watch(join(repo.path, '.omp-backlog'), { recursive: true }, () => wake());
        watcher.on('error', () => { watcher.close(); watchers.delete(repo.id); });
        watchers.set(repo.id, watcher);
      } catch { /* A missing backlog directory is retried by periodic reconciliation. */ }
    }
  }

  async function cycle() {
    await reconcileTickets(store);
    syncWatchers();
    await recover();
    for (const execution of executions.values()) {
      if (execution.run.lifecycle && !execution.stopping) {
        try { guard(execution); } catch (error) { void stop(execution, 'blocked', errorMessage(error)); }
      }
      if (execution.run.status === 'stopping' && !execution.stopping) void stop(execution, 'interrupted', execution.run.error);
    }
    const now = Date.now();
    for (const ticket of store.list('tickets')) {
      const previous = stable.get(key(ticket));
      if (!previous || previous.revision !== ticket.revision) stable.set(key(ticket), { revision: ticket.revision, since: now });
    }
    if (runtime.closed || store.settings().paused || !hasCapacity()) return;
    const repos = store.list('repos').sort((a, b) => a.lastStarted - b.lastStarted || a.id.localeCompare(b.id));
    for (const repo of repos) {
      if (runtime.closed || store.settings().paused || !hasCapacity()) return;
      if (runSummaries(store).some(run => run.repoId === repo.id && isClaimed(run.status))) continue;
      const tickets = store.list('tickets').filter((ticket) => ticket.repoId === repo.id && eligible(store, repo, ticket)).sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
      for (const candidate of tickets) {
        const observed = stable.get(key(candidate));
        if (!observed || now - observed.since < QUIET_MS) { wake(); continue; }
        try {
          const claimed = await workspaceOperation(store, repo.id, async workspace => {
            const currentRepo = store.get('repos', repo.id);
            if (!currentRepo || currentRepo.path !== repo.path || currentRepo.git !== repo.git) return null;
            if (runtime.closed || store.settings().paused || !hasCapacity() || claimedWorkspaceConflict(store, repo, workspace)) return null;
            if (repo.git && currentRepo.handoff?.continueTicketId !== candidate.id) {
              const handoff = await inspectWorkspaceHandoff(repo);
              if (handoff) {
                const current = store.get('repos', repo.id);
                if (current) store.save('repos', { ...current, handoff });
                return null;
              }
            }
            let lifecycle: Run['lifecycle'];
            if (repo.completion?.mode === 'autonomous') {
              const policy = structuredClone(repo.completion);
              const continued = currentRepo.handoff?.continueTicketId === candidate.id ? await continuedBaseline(repo, currentRepo.handoff, candidate.id) : null;
              if (continued === undefined) return null;
              const baseline = continued?.baseline ?? await captureBaseline(store, repo);
              const recipeHash = await recipeIdentity(repo, policy.verification);
              if (recipeHash !== policy.recipeHash) throw new Error('Authorized verification recipe changed; explicitly review and save completion policy again');
              lifecycle = { policy, phase: 'implementing', baseline, ...(continued ? { previousCandidate: continued.leftover } : {}), recipeHash, corrections: 0, recoveries: 0, authorTokens: 0, reviewerTokens: 0, verification: [], reviews: [] };
            }
            await assertWorkspaceIdentity(repo, workspace);
            return store.transaction(() => {
              const freshRepo = store.get('repos', repo.id);
              const fresh = store.get('tickets', key(candidate));
              if (runtime.closed || !fresh || !freshRepo || freshRepo.path !== repo.path || freshRepo.git !== repo.git || store.settings().paused || !eligible(store, freshRepo, fresh) || fresh.revision !== candidate.revision || !hasCapacity() || claimedWorkspaceConflict(store, freshRepo, workspace)) return null;
              if (lifecycle && (freshRepo.completion?.mode !== 'autonomous' || freshRepo.completion.revision !== lifecycle.policy.revision)) return null;
              const run: Run = { id: crypto.randomUUID(), repoId: repo.id, ticketId: fresh.id, revision: fresh.revision, workspace, status: 'running', started: Date.now(), finished: null, pid: null, sessionId: null, sessionFile: null, snapshot: '', transcript: '', evidence: [], blocker: null, changedFiles: '', dialog: null, error: null };
              run.recoveryContext = recoveryContext(store, fresh);
              run.configuration = resolveRunConfiguration(store.settings(), fresh);
              if (run.recoveryContext) {
                const source = store.get('runs', run.recoveryContext.sourceRunId);
                run.configuration.engineeringMode = runEngineeringMode(source?.configuration);
              }
              if (lifecycle) run.lifecycle = lifecycle;
              store.save('runs', run);
              store.save('tickets', { ...fresh, status: 'running', runId: run.id });
              store.save('repos', { ...freshRepo, lastStarted: run.started });
              return executionFor(run, freshRepo, fresh);
            });
          });
          if (claimed) {
            store.notify();
            void launch(claimed.run, claimed.repo, claimed.ticket, false, claimed).catch(error => fail(claimed, errorMessage(error)));
            break;
          }
        } catch (error) {
          if (errorMessage(error) === 'Another workspace operation is in progress') { wake(); break; }
          const current = store.get('repos', repo.id);
          if (current) store.save('repos', { ...current, handoff: { id: crypto.randomUUID(), runId: null, detected: Date.now(), files: [], reason: `Workspace admission blocked: ${redact(errorMessage(error))}` } });
          break;
        }
        if (store.get('repos', repo.id)?.handoff) break;
      }
    }
  }

  function wake() {
    if (runtime.closed) return;
    clearTimeout(debounce);
    debounce = setTimeout(() => { void reconcile().catch((error: unknown) => {
      const current = errorMessage(error);
      if (lastError !== current) { console.error(`Scheduler reconciliation failed: ${redact(current)}`); lastError = current; }
    }); }, QUIET_MS);
  }

  async function reconcile() {
    if (runtime.closed) return;
    queued = true;
    if (pumping) return pumping;
    pumping = (async () => {
      while (queued && !runtime.closed) { queued = false; await cycle(); }
    })();
    try { await pumping; lastError = ''; }
    finally { pumping = null; }
  }

  /** Stop timers and watchers, then wait for an in-flight cycle. The caller sets `closed` first. */
  async function close() {
    clearTimeout(debounce);
    for (const watcher of watchers.values()) watcher.close();
    watchers.clear();
    if (pumping) await pumping.catch(() => {});
  }

  return { recover, wake, reconcile, close };
}
