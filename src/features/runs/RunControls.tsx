import { Button, Modal, Tooltip } from 'antd';
import { ArrowsInIcon, PauseIcon, PlayIcon, XIcon } from '@phosphor-icons/react';
import type { RunSummary } from '../../../shared/contracts';
import { runsApi } from '../../lib/api';
import type { Execute, RequestApi } from '../../lib/http';

export default function RunControls({ run, api, execute, busy }: { run: RunSummary; api: RequestApi; execute: Execute; busy: boolean }) {
  const [modal, modalContext] = Modal.useModal();
  async function cancel() {
    if (!await modal.confirm({ title: `Cancel run ${run.ticketId}?`, autoFocusButton: 'cancel', okText: 'Cancel selected run', okButtonProps: { danger: true }, cancelText: 'Keep run', content: 'This stops only the selected run. Partial work remains in its project; completed actions are not rolled back. Other runs and new-start permissions are unchanged.' })) return;
    await execute('Cancellation requested for selected run. Partial work remains; no rollback.', async () => { await runsApi.control(api, run.id, 'cancel'); });
  }
  return <>{modalContext}{run.status === 'running' && <Button icon={<PauseIcon size={16} aria-hidden="true" />} disabled={busy} onClick={() => void execute('Pause requested. Wait for the selected run to stop.', async () => { await runsApi.control(api, run.id, 'pause'); })}>Pause run</Button>}{run.status === 'running' && <Tooltip title={run.progress?.compaction?.active ? 'Compaction in progress' : 'OMP pauses the current turn, summarizes the context, then the agent keeps going'}><Button icon={<ArrowsInIcon size={16} aria-hidden="true" />} disabled={busy || !!run.dialog || !!run.progress?.compaction?.active} onClick={() => void execute('Compaction requested. The agent continues after OMP compacts its context.', async () => { await runsApi.control(api, run.id, 'compact'); })}>{run.progress?.compaction?.active ? 'Compacting…' : 'Compact now'}</Button></Tooltip>}{run.status === 'paused' && <Button icon={<PlayIcon size={16} aria-hidden="true" />} disabled={busy} onClick={() => void execute('Explicit run resume requested.', async () => { await runsApi.control(api, run.id, 'resume'); })}>Resume run</Button>}{['running', 'paused'].includes(run.status) && <Button danger icon={<XIcon size={16} aria-hidden="true" />} disabled={busy} onClick={() => void cancel()}>Cancel run</Button>}</>;
}
