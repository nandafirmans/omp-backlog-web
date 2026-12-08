import type { ReactNode } from 'react';
import { CheckCircleIcon } from '@phosphor-icons/react';

export type Receipt = { kind: 'commit'; commit: string; subject: string; files: number } | { kind: 'discard'; backup: string; files: number };

const count = (files: number) => `${files} ${files === 1 ? 'file' : 'files'}`;

/** Outcome of a commit or discard, with recheck controls while the workspace gate stays. */
export default function CommitReceipt({ receipt, rechecking, recheckActions }: { receipt: Receipt; rechecking: boolean; recheckActions: ReactNode }) {
  return <section className="panel workspace-review-done" role="status" aria-labelledby="workspace-review-done-title">
    <CheckCircleIcon size={28} weight="fill" aria-hidden="true" />
    <div>
      {receipt.kind === 'commit' ? <>
        <h2 id="workspace-review-done-title">Commit created</h2>
        <p className="workspace-review-done-commit"><code title={receipt.commit}>{receipt.commit.slice(0, 12)}</code> {receipt.subject}</p>
        <p className="muted">{count(receipt.files)} committed locally. Nothing was pushed.</p>
      </> : <>
        <h2 id="workspace-review-done-title">Changes discarded</h2>
        <p>{count(receipt.files)} returned to the last commit. Backup: <code>{receipt.backup}</code></p>
        <p className="muted">Copy files back from the backup folder if you need them.</p>
      </>}
      {rechecking
        ? <p className="muted">Rechecking workspace…</p>
        : <><p>Automatic recheck did not release the gate. New starts stay blocked until a recheck finds Git clean; eligible tickets then start under existing permissions.</p>{recheckActions}</>}
    </div>
  </section>;
}
