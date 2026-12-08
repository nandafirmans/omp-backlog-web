import { useCallback, useRef, useState } from 'react';
import { clearPendingTurn, readPendingTurn, storePendingTurn, type PendingAgentTurn } from './pendingAgentTurn';

/** Browser-persisted Send awaiting host confirmation for the open chat. Host calls stay with the caller. */
export function usePendingTurn() {
  const [pending, setPending] = useState<PendingAgentTurn>();
  // False until storage was read for the open chat: sending must wait so a saved Send is never shadowed.
  const [ready, setReady] = useState(false);
  const [unknown, setUnknown] = useState(false);
  const [checkFailed, setCheckFailed] = useState(false);
  const opened = useRef('');

  /** Resets for a newly opened chat; `onRestored` runs only if that chat is still open when storage answers. */
  async function open(workspaceId: string, onRestored: (turn: PendingAgentTurn | undefined) => void) {
    opened.current = workspaceId;
    setPending(undefined); setReady(false); setUnknown(false); setCheckFailed(false);
    try {
      const turn = await readPendingTurn(workspaceId);
      if (opened.current !== workspaceId) return;
      setPending(turn); setReady(true);
      onRestored(turn);
    } catch (cause) {
      setCheckFailed(true);
      throw cause;
    }
  }

  async function recheck(workspaceId: string) {
    setPending(await readPendingTurn(workspaceId)); setReady(true); setCheckFailed(false);
  }

  async function track(turn: PendingAgentTurn) {
    await storePendingTurn(turn);
    setPending(turn); setUnknown(false);
  }

  // Stable: the caller's status poll depends on these and must not restart every render.
  const settle = useCallback(async (turn: PendingAgentTurn) => {
    await clearPendingTurn(turn);
    // A late clear must not wipe the Send restored for a chat opened meanwhile.
    if (opened.current === turn.workspaceId) { setPending(undefined); setUnknown(false); }
  }, []);
  const markUnknown = useCallback(() => setUnknown(true), []);

  return { pending, ready, unknown, checkFailed, open, recheck, track, settle, markUnknown };
}
