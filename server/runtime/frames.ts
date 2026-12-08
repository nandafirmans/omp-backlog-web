import type { Dialog, Run, Ticket } from '../../shared/contracts';
import { object } from './rpc';
import type { Frame } from './rpc';
import { assertVerifiedCriteria, recordEvidence } from './evidence';
import { transcriptValue } from './transcript';
import { blockerDetails, engineeringBlockerCategory, recoveryCategory } from './recovery';
import { captureCandidate } from '../autonomy/autonomy';
import { parseDialogForm } from '../../shared/form-dialog';
import { errorMessage } from '../../shared/errors';
import type { Execution, Result, RuntimeState } from './state';
import { redact } from './state';
import type { Executions } from './execution';
import type { Lifecycle } from './lifecycle';
import { safeIncompleteVerificationRecovery } from './lifecycle';

export function parseResult(value: unknown, ticket: Ticket): Result {
  const result = object(value);
  if (result.revision !== ticket.revision || (result.status !== 'complete' && result.status !== 'blocked')) throw new Error('Result must match this run revision and declare complete or blocked');
  if (!Array.isArray(result.evidence)) throw new Error('Result evidence must be an array');
  const evidence = new Map<string, string>();
  for (const item of result.evidence) {
    const entry = object(item);
    if (typeof entry.criterion !== 'string' || !ticket.criteria.includes(entry.criterion)
      || typeof entry.evidence !== 'string' || !entry.evidence.trim() || entry.evidence.length > 16_000 || evidence.has(entry.criterion)) {
      throw new Error('Each evidence entry must name one exact acceptance criterion and concrete observed evidence');
    }
    evidence.set(entry.criterion, entry.evidence.trim());
  }
  if (result.status === 'complete' && ticket.criteria.some((criterion) => !evidence.has(criterion))) throw new Error('Completion requires evidence for every acceptance criterion');
  let blocker: string | null = null;
  let details: Run['blockerDetails'];
  if (result.status === 'blocked') {
    if (typeof result.prerequisite !== 'string' || !result.prerequisite.trim() || typeof result.unblock !== 'string' || !result.unblock.trim()) {
      throw new Error('Blocked results require the exact unavailable prerequisite and required unblock action');
    }
    details = blockerDetails(result);
    blocker = `Prerequisite: ${details.prerequisite}\nUnblock: ${details.unblock}`;
  }
  return { status: result.status, evidence: ticket.criteria.filter((criterion) => evidence.has(criterion)).map((criterion) => `${criterion}\nEvidence: ${evidence.get(criterion)}`), blocker, ...(details ? { details } : {}) };
}

/** Author-session frames: progress, dialogs, host tool submissions and settlement signals. */
export function createFrameHandler(runtime: RuntimeState, exec: Executions, lifecycle: Lifecycle, settled: (execution: Execution) => Promise<void>) {
  const { store } = runtime;
  const { owns, persist, transcript, stop, fail } = exec;
  const { freshAuthority, observation, readRecovered, recoverBlockedEngineering, recoverIncompleteVerification } = lifecycle;

  function onFrame(execution: Execution, frame: Frame) {
    if (!owns(execution)) return;
    if (execution.conversation.frame(frame)) persist(execution);
    if (['auto_compaction_start', 'auto_compaction_end', 'manual_compaction_start', 'manual_compaction_end'].includes(String(frame.type)) && execution.run.progress) {
      const starting = String(frame.type).endsWith('_start');
      const kind = String(frame.type).startsWith('manual') ? 'Requested' : 'Native';
      const lastEvent = starting ? `${kind} OMP compaction started` : frame.aborted === true ? `${kind} OMP compaction aborted` : frame.errorMessage ? `${kind} OMP compaction failed: ${redact(String(frame.errorMessage)).slice(0, 1000)}` : frame.skipped === true ? `${kind} OMP compaction skipped` : `${kind} OMP compaction ended`;
      const sampled = Date.now();
      const completed = !starting && frame.aborted === false && frame.skipped !== true && !frame.errorMessage && frame.willRetry !== true && frame.result !== null && typeof frame.result === 'object' && !Array.isArray(frame.result);
      execution.run.progress.compaction = { ...execution.run.progress.compaction, active: starting, sampled, lastEvent, ...(completed ? { lastCompletedAt: sampled } : {}) };
      persist(execution);
    }
    if (frame.type === 'prompt_result' && frame.status === 'error') fail(execution, String(object(frame.error).message ?? 'Provider turn failed'));
    if (frame.type === 'rpc_frame_error' || (frame.type === 'notice' && frame.level === 'error')) fail(execution, String(frame.message ?? frame.error ?? 'OMP transport or persistence error'));
    if (frame.type === 'message_end') {
      const entry = object(frame.message);
      if (entry.role === 'assistant') {
        if (entry.stopReason === 'error') fail(execution, String(entry.errorMessage ?? 'Provider turn failed'));
        const text = execution.conversation.text('agent', String(frame.messageId));
        if (text) transcript(execution, `\nAgent: ${text}\n`);
      }
    }
    if (frame.type === 'tool_execution_start') {
      if (execution.run.progress) {
        execution.run.progress.phase = 'Tool activity observed';
        execution.run.progress.latestAction = redact(String(frame.toolName ?? 'unknown')).slice(0, 200);
      }
      transcript(execution, `\nTool: ${String(frame.toolName ?? 'unknown')}\n`);
    }
    if (frame.type === 'tool_execution_end' && frame.isError === true) transcript(execution, `Tool reported an error: ${transcriptValue(frame.result ?? '')}\n`);
    if (frame.type === 'extension_ui_request') {
      const method = String(frame.method);
      const form = method === 'form' ? parseDialogForm(String(frame.html ?? '')) : null;
      if (method === 'cancel') {
        if (execution.run.dialog?.id === frame.targetId) { execution.run.dialog = null; if (execution.run.progress) execution.run.progress.phase = 'Dialog canceled; no approval granted'; persist(execution); }
      } else if (['select', 'confirm', 'input', 'editor'].includes(method)) {
        if (typeof frame.id !== 'string' || execution.run.dialog) { fail(execution, 'Unsupported concurrent or malformed OMP dialog; no approval granted'); return; }
        // ask's timeout defaults can choose recommended answers; do not enable compound ask.
        execution.run.dialog = { ...frame, id: frame.id, method } as Dialog;
        if (execution.run.progress) execution.run.progress.phase = 'Waiting for explicit answer';
        persist(execution);
      } else if (form) {
        if (typeof frame.id !== 'string' || execution.run.dialog) { fail(execution, 'Unsupported concurrent or malformed OMP dialog; no approval granted'); return; }
        // Agent HTML is never stored or rendered; only the parsed fields reach the dashboard.
        execution.run.dialog = { id: frame.id, method, title: 'Agent question', form };
        if (execution.run.progress) execution.run.progress.phase = 'Waiting for explicit answer';
        persist(execution);
      } else if (['notify', 'setStatus', 'setWidget', 'setTitle', 'set_editor_text'].includes(method)) {
        execution.conversation.add('system', `${method}: ${String(frame.message ?? frame.text ?? frame.title ?? '')}`);
        transcript(execution, `${method}: ${String(frame.message ?? frame.text ?? frame.title ?? '')}\n`);
      } else {
        if (typeof frame.id === 'string' && execution.rpc) execution.rpc.send({ type: 'extension_ui_response', id: frame.id, cancelled: true });
        fail(execution, `Unsupported OMP UI method ${method}; failed closed`);
      }
    }
    if (frame.type === 'host_tool_call') {
      execution.hostWork = execution.hostWork.then(async () => {
        try {
          if (typeof frame.id !== 'string' || execution.stopping) throw new Error('Run no longer accepts host tool submissions');
          if (execution.run.lifecycle) {
            await freshAuthority(execution);
            if (!['implementing', 'correcting', 'recovering'].includes(execution.run.lifecycle.phase)) throw new Error('Author submissions are closed during host-owned phases');
            const state = await execution.rpc?.command('get_state');
            readRecovered(execution, 'get_state');
            if (state?.sessionId !== execution.run.lifecycle.authorSessionId) throw new Error('Author submission came from a different session');
          }
          let response: string;
          if (frame.toolName === 'backlog_evidence') {
            execution.result = null;
            const receipt = await recordEvidence(store, execution.run, execution.ticket, frame.arguments);
            execution.run.verification = [...(execution.run.verification ?? []), receipt];
            if (execution.run.progress) execution.run.progress.phase = 'Verification submitted (agent report)';
            execution.result = null;
            response = `Receipt ${receipt.id} stored. Source: agent report; host recorded artifact bytes/hash only, not semantic correctness.`;
          } else if (frame.toolName === 'backlog_result') {
            execution.result = null;
            const result = parseResult(frame.arguments, execution.ticket);
            if (result.status === 'complete') assertVerifiedCriteria(execution.ticket, execution.run.verification ?? []);
            if (execution.run.lifecycle) {
              const files = object(frame.arguments).files;
              if (!Array.isArray(files) || files.length > 500 || files.some(path => typeof path !== 'string' || !path || path.length > 1000) || new Set(files).size !== files.length) throw new Error('Autonomous results require the exact authored file list (files), including deletions; use [] for no-op');
              if (result.status === 'complete') {
                // Bounce a wrong manifest to the live author instead of failing the run after it exits.
                const { lifecycle } = execution.run;
                await captureCandidate(store, execution.repo, lifecycle.baseline, files as string[], lifecycle.previousCandidate).catch((error: unknown) => {
                  throw new Error(`Report not recorded: ${errorMessage(error)}. Fix the files array to list every path changed since this run started (across all attempts, including deletions) and call backlog_result again.`);
                });
              }
              execution.run.lifecycle.authorFiles = files as string[];
            }
            execution.result = result;
            execution.run.evidence = result.evidence;
            execution.run.blocker = result.blocker;
            execution.run.blockerDetails = result.details;
            response = result.status === 'blocked' ? 'Blocker recorded. The host will stop this worker; do not claim completion.' : execution.run.lifecycle ? 'Author report recorded, not Done. Settle now; the host independently verifies, reviews and publishes. You have no commit authority.' : 'Result recorded for human review, not marked Done. Complete your achieved goal and settle; do not start another ticket.';
          } else throw new Error('Unknown host tool');
          execution.conversation.hostResult(frame, response);
          persist(execution);
          execution.rpc?.send({ type: 'host_tool_result', id: frame.id, result: { content: [{ type: 'text', text: response }] } });
          if (execution.result?.status === 'blocked') {
          const input = object(frame.arguments);
          const incomplete = safeIncompleteVerificationRecovery(execution.run, execution.ticket, input);
          const engineering = execution.run.lifecycle && input.recoverableCause === 'engineering_failure' && !execution.run.dialog
            && (input.failureCategory === undefined || input.failureCategory === 'engineering_failure')
            && !String(input.permission ?? '').trim() && execution.run.blockerDetails
            && Boolean(execution.run.blockerDetails.attempted?.trim()) && Boolean(execution.run.blockerDetails.verification?.trim())
            && engineeringBlockerCategory(execution.run.blockerDetails, execution.run.lifecycle.authorFiles ?? []) === 'unknown';
          if (incomplete || engineering) {
            const record = observation(execution, incomplete ? 'incomplete_verification' : 'author_blocked', execution.run.blocker ?? 'Author blocked', incomplete ? 'incomplete_verification' : 'engineering_failure', 'recoveries');
            execution.run.lifecycle!.phase = 'verifying';
            persist(execution);
            queueMicrotask(() => {
              // Without goal mode the author can report before launch setup finishes; never stop it mid-setup.
              execution.phaseWork = execution.initialized.then(() => incomplete ? recoverIncompleteVerification(execution) : recoverBlockedEngineering(execution, record));
              void execution.phaseWork.catch(error => fail(execution, errorMessage(error))).finally(() => { execution.phaseWork = null; });
            });
          } else {
            if (execution.run.lifecycle) {
              const record = observation(execution, 'author_blocked', execution.run.blocker ?? 'Author blocked', 'unsafe_or_unknown', 'recoveries');
              record.state = 'needs_assistance'; record.category = recoveryCategory(execution.run.blocker ?? ''); record.finished = Date.now(); persist(execution);
            }
            void stop(execution, 'blocked');
          }
        }
        } catch (error) {
          execution.conversation.hostResult(frame, errorMessage(error), true);
          persist(execution);
          execution.rpc?.send({ type: 'host_tool_result', id: frame.id, isError: true, result: { content: [{ type: 'text', text: redact(errorMessage(error)) }] } });
        }
      }).catch(error => fail(execution, errorMessage(error)));
    }
    if (frame.type === 'host_uri_request') {
      execution.rpc?.send({ type: 'host_uri_result', id: frame.id, isError: true, error: 'No host URI access is registered' });
      fail(execution, 'Unexpected host URI request');
    }
    if (frame.type === 'session_settled' || (frame.type === 'prompt_result' && frame.sessionSettled === true)) void settled(execution);
  }

  return onFrame;
}
