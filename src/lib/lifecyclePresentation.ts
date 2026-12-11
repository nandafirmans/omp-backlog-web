import type { Lifecycle, Run } from '../../shared/contracts';

export const lifecycleLabels: Record<Lifecycle['phase'], string> = {
  implementing: 'Implementing', verifying: 'Host verification', reviewing: 'Independent review', correcting: 'Correcting', recovering: 'Recovering', publishing: 'Local publication', complete: 'Complete', assistance: 'Needs assistance',
};

export function lifecycleOwnsCompletion(run?: Pick<Run, 'lifecycle'>): boolean {
  return !!run?.lifecycle && run.lifecycle.phase !== 'assistance' && run.lifecycle.phase !== 'complete';
}

export function terminalHostFailure({ status, lifecycle }: Pick<Run, 'status' | 'lifecycle'>) {
  if (status !== 'failed' || lifecycle?.phase !== 'assistance') return;
  // A failed check can also be followed by a repair, review, or an unrelated failure.
  const recovery = lifecycle.recoveryHistory?.at(-1);
  if (recovery?.source !== 'host_verification' || recovery.state !== 'needs_assistance') return;
  if (lifecycle.verification.length <= (lifecycle.verificationFloor ?? 0)) return;
  const receipt = lifecycle.verification.at(-1);
  if (!receipt || receipt.id !== recovery.hostVerificationId || receipt.outcome === 'passed') return;

  const lines = receipt.output.split('\n');
  const firstError = receipt.outcome === 'failed' && lines.find(line => /\b(?:\w*error|fail(?:ed|ure)?|expected)\b/iu.test(line));
  const line = firstError || lines.findLast(line => line.trim() && !line.startsWith('[Host output truncated at '));
  const diagnostic = line?.trim() ?? '';
  return { receipt, diagnostic: diagnostic.length > 240 ? `${diagnostic.slice(0, 239)}…` : diagnostic };
}
