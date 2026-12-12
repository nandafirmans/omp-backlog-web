import { useState } from 'react';
import { message, Modal } from 'antd';
import { isClaimed, type Repo, type Snapshot } from '../../../shared/contracts';
import { errorMessage } from '../../../shared/errors';
import { reconcileWorkspace } from '../../lib/api';
import type { Execute, RequestApi } from '../../lib/http';

export interface WorkspaceProps { snapshot: Snapshot; api: RequestApi; refresh: () => Promise<void>; onError: (message: string) => void }

export function useWorkspaceActions({ snapshot, api, refresh, onError }: WorkspaceProps, repo?: Repo) {
  const [pending, setPending] = useState('');
  const [toast, toastContext] = message.useMessage({ duration: 4, maxCount: 3 });
  const [modal, modalContext] = Modal.useModal();
  const claimedRuns = snapshot.runs.filter(value => isClaimed(value.status));
  const workspaceOwned = claimedRuns.some(run => run.repoId === repo?.id);
  const busy = !!pending;

  const execute: Execute = async (name, work) => {
    setPending(name); onError('');
    try { await work(); await refresh(); void toast.success(name); return true; }
    catch (cause) { void toast.error({ content: errorMessage(cause), duration: 8 }); return false; }
    finally { setPending(''); }
  };

  async function recheckWorkspace() {
    if (!repo?.handoff || workspaceOwned || busy) return;
    const { id: handoffId } = repo.handoff;
    if (!await modal.confirm({ title: 'Recheck reconciled workspace?', content: 'This only inspects Git status. A clean result releases this project gate; eligible tickets may start under existing permissions. Dirty or unavailable Git remains blocked. No files will be changed.', okText: 'Recheck workspace', cancelText: 'Keep blocked' })) return;
    await execute('Workspace reconciled. Existing execution permissions still apply.', async () => { await reconcileWorkspace(api, repo.id, handoffId); });
  }

  return { execute, busy, modal, modalContext, toastContext, claimedRuns, workspaceOwned, recheckWorkspace };
}
