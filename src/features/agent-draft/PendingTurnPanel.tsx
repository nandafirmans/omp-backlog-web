import { Button } from 'antd';
import type { PendingAgentTurn } from './pendingAgentTurn';

interface Props {
  /** Saved Send awaiting reconciliation; absent when only the storage check failed. */
  pending?: PendingAgentTurn;
  storageUnchecked: boolean;
  /** Host has not confirmed acceptance, so retry and discard become available. */
  unknown: boolean;
  disabled: boolean;
  retryUnavailable: boolean;
  onCheck: (turn: PendingAgentTurn) => void;
  onRetry: (turn: PendingAgentTurn) => void;
  onDiscard: (turn: PendingAgentTurn) => void;
  onCheckStorage: () => void;
}

/** Recovery for a Send whose outcome is uncertain; never replays a turn without an explicit retry. */
export default function PendingTurnPanel({ pending, storageUnchecked, unknown, disabled, retryUnavailable, onCheck, onRetry, onDiscard, onCheckStorage }: Props) {
  return <aside className="agent-pending-turn" aria-label="Pending Send recovery">
    <h3>Pending Send recovery</h3>
    <p>{pending ? `Request ${pending.key} is preserved with its exact message, context selection and upload bytes. A lost response is not a failed model turn.` : 'Saved Sends in this browser could not be read. Check again before sending.'}</p>
    {pending && <><details><summary>Submitted request</summary><pre>{String(pending.entries.find(entry => entry.name === 'prompt')?.value ?? '')}</pre><p>Started {new Date(pending.createdAt).toLocaleString()}. Composer edits do not change this saved request.</p></details><div className="toolbar">
      <Button disabled={disabled} onClick={() => onCheck(pending)}>Check pending Send</Button>
      <Button disabled={retryUnavailable || !unknown} onClick={() => onRetry(pending)}>Retry exact saved request</Button>
      <Button disabled={disabled || !unknown} onClick={() => onDiscard(pending)}>Discard unaccepted request</Button>
    </div><p className="muted">Retry first checks host state and reuses the original key and bytes. Discard records a host rejection before clearing browser storage, so a delayed request cannot start inference.</p></>}
    {storageUnchecked && <Button disabled={disabled} onClick={onCheckStorage}>Check pending storage</Button>}
  </aside>;
}
