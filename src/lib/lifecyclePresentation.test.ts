import { expect, test } from 'bun:test';
import type { HostVerification, Lifecycle, RecoveryHistory } from '../../shared/contracts';
import { lifecycleLabels, lifecycleOwnsCompletion, terminalHostFailure } from './lifecyclePresentation.ts';

const lifecycle: Lifecycle = {
  policy: { mode: 'autonomous', revision: 'policy', updated: 1, verification: { argv: ['verify'], files: ['verify'], timeoutSeconds: 300 }, recipeHash: 'recipe', reviewerModel: 'provider/reviewer', maxCorrections: 2, maxRecoveries: 1 },
  phase: 'implementing', baseline: { head: 'head', ref: 'refs/heads/main', tree: 'tree', indexHash: 'index', fingerprint: 'fingerprint', files: [], captured: 1 },
  recipeHash: 'recipe', corrections: 0, recoveries: 0, authorTokens: 0, verification: [], reviews: [],
};

test('all active autonomous phases retain completion authority instead of routine human Done', () => {
  for (const phase of ['implementing', 'verifying', 'reviewing', 'correcting', 'recovering', 'publishing'] as const) {
    expect(lifecycleOwnsCompletion({ lifecycle: { ...lifecycle, phase } })).toBe(true);
    expect(lifecycleLabels[phase].length).toBeGreaterThan(0);
  }
});

test('human defaults and settled assistance preserve existing operator controls', () => {
  expect(lifecycleOwnsCompletion()).toBe(false);
  expect(lifecycleOwnsCompletion({})).toBe(false);
  expect(lifecycleOwnsCompletion({ lifecycle: { ...lifecycle, phase: 'assistance' } })).toBe(false);
  expect(lifecycleOwnsCompletion({ lifecycle: { ...lifecycle, phase: 'complete' } })).toBe(false);
  expect(lifecycleLabels.assistance).toBe('Needs assistance');
});

const hostCheck: HostVerification = {
  id: 'host-1', source: 'host_execution', candidateTree: 'candidate', recipeHash: 'recipe', argv: ['bun', 'verify.ts'],
  started: 1, finished: 2, exitCode: 42, outcome: 'failed', output: '',
};
const assistance: RecoveryHistory = {
  id: 'history-1', runId: 'run', ticketId: 'ticket', revision: 'revision', engineeringMode: 'standard',
  source: 'host_verification', category: 'engineering_failure', state: 'needs_assistance',
  fingerprint: 'fingerprint', diagnosticFingerprint: 'diagnostic', diagnostic: '', allowance: 'corrections', ordinal: 0,
  strategy: '', instructions: '', recorded: 2, tokensBefore: 0, originalEvidence: [], originalVerification: [],
  originalBlocker: null, hostVerificationId: hostCheck.id,
};
const failedLifecycle: Lifecycle = { ...lifecycle, phase: 'assistance', verification: [hostCheck], recoveryHistory: [assistance] };

test('a terminal host failure previews the error line, not command chatter or a full log', () => {
  const error = `AssertionError: expected ${'x'.repeat(400)}`;
  const receipt = { ...hostCheck, output: `running checks\n  ${error}\nlog footer` };
  expect(terminalHostFailure({ status: 'failed', lifecycle: { ...failedLifecycle, verification: [receipt] } })).toEqual({
    receipt, diagnostic: `${error.slice(0, 239)}…`,
  });
});

test('a blocked host check keeps the real cause and no exit code', () => {
  const receipt = { ...hostCheck, outcome: 'blocked' as const, exitCode: null, output: 'starting check\nVerification cancelled or timed out.\n[Host output truncated at 60 KiB; this is not the complete command output.]' };
  expect(terminalHostFailure({ status: 'failed', lifecycle: { ...failedLifecycle, verification: [receipt] } })).toEqual({
    receipt, diagnostic: 'Verification cancelled or timed out.',
  });
});

test('stale host failures do not replace later author or reviewer errors', () => {
  for (const state of [
    { ...failedLifecycle, verificationFloor: 1 },
    { ...failedLifecycle, recoveryHistory: [] },
    { ...failedLifecycle, recoveryHistory: [assistance, { ...assistance, source: 'reviewer' as const }] },
    { ...failedLifecycle, verification: [hostCheck, { ...hostCheck, id: 'host-2', outcome: 'passed' as const }] },
  ]) expect(terminalHostFailure({ status: 'failed', lifecycle: state })).toBeUndefined();
  expect(terminalHostFailure({ status: 'running', lifecycle: { ...failedLifecycle, phase: 'correcting' } })).toBeUndefined();
});
