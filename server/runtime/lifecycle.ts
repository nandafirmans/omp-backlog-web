import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { HostVerification, RecoveryHistory, Run, Store, Ticket } from '../../shared/contracts';
import { isClaimed, runEngineeringMode } from '../../shared/contracts';
import { reconcileTickets } from '../tickets/tickets';
import { accountedTokens, object } from './rpc';
import { classifyEngineeringFailure, missingAuthoredArtifact, recoveryAllowance, recoveryCategory, recoveryDiagnostic, recoveryFingerprint, repairReserve } from './recovery';
import { assertCandidate, captureCandidate, publishCandidate, reconcilePublication, verifyCandidate } from '../autonomy/autonomy';
import { reviewCandidate } from '../autonomy/autonomy-review';
import { assertWorkspaceIdentity, claimedWorkspaceConflict } from '../workspace/workspace-identity';
import { identity } from './process-identity';
import { runSummaries } from '../store';
import type { Execution, RuntimeState, Launch } from './state';
import { privateDir, redact } from './state';
import { command } from './git';
import type { Executions } from './execution';

export function assertAutonomyAuthority(store: Store, run: Run) {
  const lifecycle = run.lifecycle;
  const repo = store.get('repos', run.repoId);
  const ticket = store.get('tickets', `${run.repoId}/${run.ticketId}`);
  if (!lifecycle || !repo || repo.completion?.mode !== 'autonomous' || repo.completion.revision !== lifecycle.policy.revision
    || repo.completion.recipeHash !== lifecycle.recipeHash
    || ticket?.runId !== run.id || ticket.revision !== run.revision || ticket.removed || ticket.error
    || (lifecycle.authorSessionId !== undefined && lifecycle.authorSessionId !== run.sessionId)
    || (lifecycle.authorSessionFile !== undefined && lifecycle.authorSessionFile !== run.sessionFile)
    || run.status !== 'running' || (run.workspace
      ? claimedWorkspaceConflict(store, repo, run.workspace, run.id)
      : runSummaries(store).some(other => other.id !== run.id && isClaimed(other.status)))) {
    throw new Error('Autonomous authority revoked, requirements changed, or execution ownership lost; assistance required');
  }
  if (run.progress && Date.now() >= run.progress.deadline) throw new Error('Whole-attempt execution deadline exhausted');
  const total = lifecycle.authorTokens + (lifecycle.reviewerTokens ?? 0);
  if (run.progress?.tokenBudget !== null && run.progress?.tokenBudget !== undefined && total >= run.progress.tokenBudget) throw new Error('Whole-attempt token budget exhausted');
}

export function safeIncompleteVerificationRecovery(run: Run, ticket: Ticket, value: unknown) {
  const input = object(value);
  const lifecycle = run.lifecycle;
  return !!lifecycle && lifecycle.recoveries < Math.min(1, lifecycle.policy.maxRecoveries)
    && input.recoverableCause === 'incomplete_verification' && input.status === 'blocked'
    && !String(input.permission ?? '').trim() && !run.dialog
    && (input.failureCategory === undefined || input.failureCategory === 'incomplete_verification' || input.failureCategory === 'unknown')
    && recoveryCategory(`${String(input.prerequisite ?? '')} ${String(input.unblock ?? '')} ${String(input.attempted ?? '')}`) === 'unknown'
    && Array.isArray(input.evidence) && ticket.criteria.every(criterion => (input.evidence as unknown[]).some(raw => object(raw).criterion === criterion))
    && !(run.verification ?? []).some(receipt => receipt.outcome === 'failed' || receipt.outcome === 'blocked');
}

export type Lifecycle = ReturnType<typeof createLifecycle>;

/** The autonomous lifecycle: authority checks, host verification, independent review, publication and bounded repair dispatch. */
export function createLifecycle(runtime: RuntimeState, exec: Executions, launch: Launch) {
  const { store } = runtime;
  const { owns, persist, processGone } = exec;

  function guard(execution: Execution) {
    if (!owns(execution) || execution.stopping || execution.abort.signal.aborted || execution.failed) throw new Error('Autonomous phase no longer owns execution');
    assertAutonomyAuthority(store, execution.run);
  }

  async function freshAuthority(execution: Execution) {
    await reconcileTickets(store, true);
    if (!execution.run.workspace) throw new Error('Workspace ownership identity is unavailable; assistance required');
    const repo = store.get('repos', execution.repo.id);
    if (!repo) throw new Error('Repository no longer exists');
    await assertWorkspaceIdentity(repo, execution.run.workspace);
    guard(execution);
  }

  function observation(execution: Execution, source: RecoveryHistory['source'], diagnostic: string, category: RecoveryHistory['category'], allowance: RecoveryHistory['allowance']): RecoveryHistory {
    const { run } = execution;
    const lifecycle = run.lifecycle!;
    const normalized = recoveryDiagnostic(diagnostic);
    const fingerprint = recoveryFingerprint(lifecycle.recipeHash, normalized, lifecycle.candidate?.tree);
    const previous = lifecycle.recoveryHistory?.find(record => record.source === source && record.fingerprint === fingerprint && record.state === 'observed');
    if (previous) return previous;
    const record: RecoveryHistory = {
      id: crypto.randomUUID(), runId: run.id, ticketId: run.ticketId, revision: run.revision, engineeringMode: runEngineeringMode(run.configuration),
      source, category, allowance, state: 'observed', fingerprint, diagnosticFingerprint: recoveryFingerprint(lifecycle.recipeHash, normalized), diagnostic: normalized,
      candidateTree: lifecycle.candidate?.tree, ordinal: 0, strategy: '', instructions: '', recorded: Date.now(),
      tokensBefore: lifecycle.authorTokens + (lifecycle.reviewerTokens ?? 0), originalEvidence: run.evidence.map(redact),
      originalVerification: structuredClone(run.verification ?? []), originalBlocker: run.blocker, originalDetails: run.blockerDetails ? { ...run.blockerDetails } : undefined,
    };
    lifecycle.recoveryHistory = [...(lifecycle.recoveryHistory ?? []).slice(-31), record];
    persist(execution);
    return record;
  }

  function authorizeReadRetry(execution: Execution) {
    const records = execution.run.lifecycle?.recoveryHistory ?? [];
    if (records.filter(record => record.source === 'rpc_read').length >= 2) throw new Error('Whole-attempt read retry allowance exhausted; no replay authorized');
  }

  function readRecovered(execution: Execution, command: string) {
    let changed = false;
    for (const record of execution.run.lifecycle?.recoveryHistory ?? []) {
      if (record.source === 'rpc_read' && record.state === 'dispatched' && record.diagnostic.startsWith(`${command}:`)) {
        record.state = 'recovered'; record.finished = Date.now(); record.tokensAfter = execution.run.lifecycle!.authorTokens + (execution.run.lifecycle!.reviewerTokens ?? 0);
        changed = true;
      }
    }
    if (changed) persist(execution);
  }

  async function dispatchRepair(execution: Execution, record: RecoveryHistory, findings: string): Promise<boolean> {
    const { run } = execution;
    const lifecycle = run.lifecycle!;
    if (record.state !== 'observed') throw new Error('Recovery submission already claimed; no replay authorized');
    const allowance = record.allowance === 'recoveries' ? 'recoveries' : 'corrections';
    const denied = recoveryAllowance(run, allowance, record.diagnosticFingerprint);
    if (denied) {
      record.state = 'needs_assistance'; record.category = recoveryCategory(denied); record.finished = Date.now();
      for (const previous of lifecycle.recoveryHistory ?? []) if (previous !== record && previous.started && previous.state === 'dispatched') { previous.state = 'still_blocked'; previous.finished = Date.now(); }
      persist(execution); throw new Error(denied);
    }
    await freshAuthority(execution);
    for (const previous of lifecycle.recoveryHistory ?? []) {
      if (previous !== record && previous.state === 'dispatched' && previous.allowance !== 'read_retry') { previous.state = 'still_blocked'; previous.finished = Date.now(); previous.tokensAfter = lifecycle.authorTokens + (lifecycle.reviewerTokens ?? 0); }
    }
    record.tokensBefore = lifecycle.authorTokens + (lifecycle.reviewerTokens ?? 0);
    lifecycle[allowance]++;
    record.ordinal = lifecycle[allowance];
    record.state = 'authorized';
    record.strategy = record.source === 'incomplete_verification' ? 'finish_original_verification' : 'repair_reproduced_diagnostic';
    record.instructions = `Host-authorized ${record.strategy} ${record.ordinal}; resume ONLY original author session and mode. Reuse existing investigation, recorded evidence and playbook context; do not repeat broad repository analysis or reinitialize the router. Diagnose only the demonstrated failure and affected authored paths. No installs, credentials, new permissions, product decisions, weakened checks or scope expansion. Earlier author evidence and host/review passes are invalidated. Run full original final verification, independently recheck every criterion and submit fresh backlog_evidence and backlog_result; its files array must list EVERY path changed since this run started, including files from your earlier attempt, not only the files this repair touched; a fresh independent host review remains mandatory. Address ONLY:\n${findings}`;
    record.continuation = record.instructions;
    lifecycle.continuation = record.instructions;
    execution.continuation = record.instructions;
    lifecycle.phase = allowance === 'recoveries' ? 'recovering' : 'correcting';
    lifecycle.verificationFloor = lifecycle.verification.length;
    lifecycle.reviewFloor = lifecycle.reviews.length;
    if (lifecycle.candidate) lifecycle.previousCandidate = lifecycle.candidate;
    execution.result = null; execution.reminded = false; run.verification = []; run.evidence = []; run.blocker = null; delete run.blockerDetails; delete lifecycle.candidate;
    persist(execution);
    guard(execution);
    record.state = 'dispatched'; record.started = Date.now(); persist(execution);
    await launch(run, execution.repo, execution.ticket, true, execution);
    return false;
  }

  async function safeEngineeringReceipt(execution: Execution, receipt: HostVerification): Promise<boolean> {
    const lifecycle = execution.run.lifecycle!;
    if (!classifyEngineeringFailure(receipt, lifecycle.authorFiles ?? [])) return false;
    const path = missingAuthoredArtifact(receipt.output, lifecycle.authorFiles ?? []);
    return !path || /^100(?:644|755) blob [a-f0-9]+\t/u.test(await command(execution.repo.path, ['ls-tree', lifecycle.baseline.tree, '--', path]));
  }

  async function recoverBlockedEngineering(execution: Execution, record: RecoveryHistory): Promise<boolean> {
    const { run, repo } = execution;
    const lifecycle = run.lifecycle!;
    await freshAuthority(execution);
    await authorStopped(execution);
    await freshAuthority(execution);
    const denied = recoveryAllowance(run, 'recoveries', record.diagnosticFingerprint);
    if (denied) { record.state = 'needs_assistance'; record.category = recoveryCategory(denied); record.finished = Date.now(); persist(execution); throw new Error(denied); }
    lifecycle.candidate = await captureCandidate(store, repo, lifecycle.baseline, lifecycle.authorFiles, lifecycle.previousCandidate);
    lifecycle.authorFiles = lifecycle.candidate.files;
    record.candidateTree = lifecycle.candidate.tree;
    persist(execution);
    const receipt = await verifyCandidate(store, repo, run, execution.abort.signal, () => guard(execution));
    lifecycle.verification.push(receipt); record.hostVerificationId = receipt.id; record.verificationIds = [receipt.id]; persist(execution);
    await freshAuthority(execution);
    if (!await safeEngineeringReceipt(execution, receipt)) {
      record.state = 'needs_assistance'; record.category = recoveryCategory(receipt.output); record.finished = Date.now(); persist(execution);
      throw new Error('Author blocker was not independently reproduced as a safe scoped engineering failure; assistance required');
    }
    record.diagnostic = recoveryDiagnostic(receipt.output);
    record.diagnosticFingerprint = recoveryFingerprint(lifecycle.recipeHash, `${JSON.stringify(receipt.argv)}:${receipt.exitCode}:${record.diagnostic}`);
    record.fingerprint = recoveryFingerprint(lifecycle.recipeHash, `${JSON.stringify(receipt.argv)}:${receipt.exitCode}:${record.diagnostic}`, receipt.candidateTree);
    return dispatchRepair(execution, record, record.diagnostic);
  }

  async function recoverIncompleteVerification(execution: Execution): Promise<boolean> {
    const record = observation(execution, 'incomplete_verification', execution.run.blocker ?? 'Incomplete original verification', 'incomplete_verification', 'recoveries');
    await freshAuthority(execution);
    await authorStopped(execution);
    return dispatchRepair(execution, record, 'Finish ONLY missing original verification and concrete criterion reports. If unavailable, submit the exact blocker; no setup retries or unrelated repairs.');
  }

  async function authorStopped(execution: Execution) {
    clearInterval(execution.poll);
    if (execution.rpc) {
      const stats = await execution.rpc.command('get_session_stats');
      readRecovered(execution, 'get_session_stats');
      const tokens = object(stats.tokens);
      const total = accountedTokens(tokens);
      if (!Object.keys(tokens).length || !Number.isFinite(total) || total < 0) throw new Error('Author did not expose valid cumulative token accounting');
      execution.run.lifecycle!.authorTokens = Math.max(execution.run.lifecycle!.authorTokens, total);
      const reserve = repairReserve(execution.run);
      if (reserve) throw new Error(reserve);
      const rpc = execution.rpc;
      execution.rpc = null;
      if (await rpc.shutdown() !== 0) throw new Error('Author did not shut down cleanly');
    }
    if (!await processGone(execution.run)) throw new Error('Author child work still exists');
    execution.run.pid = null;
    persist(execution);
  }

  async function autonomous(execution: Execution, resumeHost = false): Promise<boolean> {
    const { run, repo, ticket } = execution;
    const lifecycle = run.lifecycle!;
    await freshAuthority(execution);
    if (resumeHost && lifecycle.publication && await reconcilePublication(store, repo, run, () => guard(execution))) {
      lifecycle.phase = 'complete'; persist(execution); return true;
    }
    lifecycle.phase = 'verifying';
    persist(execution);
    if (!resumeHost) {
      await authorStopped(execution);
      await freshAuthority(execution);
      lifecycle.candidate = await captureCandidate(store, repo, lifecycle.baseline, lifecycle.authorFiles, lifecycle.previousCandidate);
      lifecycle.authorFiles = lifecycle.candidate.files;
      for (const record of lifecycle.recoveryHistory ?? []) {
        if (record.state === 'dispatched' && record.allowance !== 'read_retry') record.workPerformed = redact(run.evidence.join('\n')).slice(0, 8000);
      }
    } else if (!lifecycle.candidate) throw new Error('Paused host phase has no durable candidate; assistance required');
    persist(execution);
    if (run.progress) run.progress.phase = 'Host verification executing';
    await freshAuthority(execution);
    const verification = await verifyCandidate(store, repo, run, execution.abort.signal, () => guard(execution));
    lifecycle.verification.push(verification);
    for (const record of lifecycle.recoveryHistory ?? []) {
      if (record.state === 'dispatched' && record.allowance !== 'read_retry') { record.verificationIds = [...(record.verificationIds ?? []), verification.id]; record.hostVerificationId = verification.id; }
    }
    persist(execution);
    guard(execution);
    let findings: string[];
    if (verification.outcome !== 'passed') {
      if (verification.outcome === 'blocked') {
        const record = observation(execution, 'host_verification', verification.output, recoveryCategory(verification.output), 'corrections');
        record.state = 'needs_assistance'; record.hostVerificationId = verification.id; record.finished = Date.now(); persist(execution);
        throw new Error(`Host verification blocked: ${verification.output}`);
      }
      if (!await safeEngineeringReceipt(execution, verification)) {
        const record = observation(execution, 'host_verification', verification.output, recoveryCategory(verification.output), 'corrections');
        record.state = 'needs_assistance'; record.hostVerificationId = verification.id; record.finished = Date.now(); persist(execution);
        throw new Error('Host failure is not a safe scoped engineering diagnostic; assistance required');
      }
      findings = [`Actual host verification failed (exit ${verification.exitCode}): ${verification.output}. Fix the demonstrated cause within this ticket; no installs or generic retries.`];
    } else {
      lifecycle.phase = 'reviewing';
      persist(execution);
      const previousTokens = lifecycle.reviewerTokens ?? 0;
      await freshAuthority(execution);
      const review = await reviewCandidate(store, repo, run, ticket, {
        signal: execution.abort.signal, guard: () => guard(execution),
        onSpawn: async pid => {
          run.pid = pid; persist(execution);
          await writeFile(join(privateDir(store, run.id), 'identity.json'), JSON.stringify(await identity(pid)), { mode: 0o600 });
        },
        onRpc: rpc => { execution.rpc = rpc; },
        onReadRetry: async event => {
          await freshAuthority(execution);
          authorizeReadRetry(execution);
          const record = observation(execution, 'rpc_read', `${event.command}: ${event.error}`, 'transient_read', 'read_retry');
          record.ordinal = event.attempt; record.state = 'dispatched'; record.started ??= Date.now(); record.strategy = 'bounded_read_retry'; record.instructions = `Retry only ${event.command} after ${event.delayMs}ms`; persist(execution);
        },
        onReadRecovered: command => readRecovered(execution, command),
        onTokens: total => {
          lifecycle.reviewerTokens = previousTokens + total;
          if (run.progress) run.progress.tokens = { total: lifecycle.authorTokens + lifecycle.reviewerTokens, sampled: Date.now(), basis: 'Cumulative OMP author session plus independent reviewer sessions' };
          persist(execution); guard(execution);
        },
      });
      execution.rpc = null;
      if (!await processGone(run)) throw new Error('Reviewer child work still exists');
      run.pid = null;
      lifecycle.reviews.push(review);
      for (const record of lifecycle.recoveryHistory ?? []) {
        if (record.state === 'dispatched' && record.allowance !== 'read_retry') { record.reviewSessionIds = [...(record.reviewSessionIds ?? []), review.sessionId]; record.reviewSessionId = review.sessionId; }
      }
      persist(execution);
      guard(execution);
      if (review.verdict === 'inconclusive') {
        const record = observation(execution, 'reviewer', review.findings.join('\n') || 'Acceptance evidence insufficient', 'unknown', 'corrections');
        record.state = 'needs_assistance'; record.reviewSessionId = review.sessionId; record.hostVerificationId = verification.id; record.finished = Date.now(); persist(execution);
        throw new Error(`Independent review inconclusive: ${review.findings.join('\n') || 'Acceptance evidence insufficient'}`);
      }
      if (review.verdict === 'pass') {
        lifecycle.phase = 'publishing';
        persist(execution);
        await freshAuthority(execution);
        await assertCandidate(store, repo, lifecycle.candidate);
        await publishCandidate(store, repo, run, () => guard(execution));
        guard(execution);
        lifecycle.phase = 'complete';
        persist(execution);
        return true;
      }
      findings = review.findings;
    }
    const source = verification.outcome === 'passed' ? 'reviewer' : 'host_verification';
    const diagnostic = verification.outcome === 'passed' ? findings.join('\n') : `${JSON.stringify(verification.argv)}:${verification.exitCode}:${verification.output}`;
    const record = observation(execution, source, diagnostic, source === 'reviewer' ? 'review_changes' : 'engineering_failure', 'corrections');
    if (source === 'host_verification') record.hostVerificationId = verification.id;
    else record.reviewSessionId = lifecycle.reviews.at(-1)?.sessionId;
    return dispatchRepair(execution, record, findings.join('\n'));
  }

  return { guard, freshAuthority, observation, authorizeReadRetry, readRecovered, recoverBlockedEngineering, recoverIncompleteVerification, autonomous };
}
