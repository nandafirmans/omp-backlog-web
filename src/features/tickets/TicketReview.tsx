import { useState } from 'react';
import type { ReactNode } from 'react';
import { Button, Select } from 'antd';
import { ArrowClockwiseIcon, ArrowSquareOutIcon, CodeIcon, FolderIcon, GitCommitIcon, WarningCircleIcon } from '@phosphor-icons/react';
import { useLinkClickHandler } from 'react-router';
import type { Repo, RunSummary, Ticket, WorkspaceReview } from '../../../shared/contracts';
import { errorMessage } from '../../../shared/errors';
import { jsonRequest, type RequestApi } from '../../lib/http';
import WorkspaceDiff from '../commit/WorkspaceDiff';
import RunEvidence from '../runs/RunEvidence';

interface Props {
  repo: Repo;
  ticket: Ticket;
  run?: RunSummary;
  actions: ReactNode;
  api: RequestApi;
  busy: boolean;
  workspaceOwned: boolean;
  schedulerPaused?: boolean;
  onRun: (id: string) => void;
  onRecheck?: () => void;
}

export default function TicketReview({ repo, ticket, run, actions, api, busy, workspaceOwned, schedulerPaused, onRun, onRecheck }: Props) {
  const projectPath = `/projects/${encodeURIComponent(repo.id)}`;
  const commitPath = `${projectPath}/review`;
  const openCommit = useLinkClickHandler<HTMLElement>(commitPath);
  const handoff = repo.handoff;
  const paused = repo.mode === 'paused' ? (schedulerPaused ? 'Project and global starts are paused.' : 'Project starts are paused.') : schedulerPaused ? 'Global starts are paused.' : '';
  return <section className="ticket-review" aria-label="Ticket review">
    {handoff && <div className="notice" role="status">
      <h3><WarningCircleIcon size={16} aria-hidden="true" />Git blocks new starts</h3>
      <p>{ticket.status === 'done' ? 'Marked Done. The Git gate is still in place.' : 'Accepting the ticket does not clear the Git gate.'}</p>
      {!handoff.files.length && <p>{handoff.reason}</p>}
      {handoff.continueTicketId && <p>Only {handoff.continueTicketId} can retry on these changes.</p>}
      {workspaceOwned && <p>Finish or stop owned work before reconciling Git.</p>}
      <div className="toolbar">
        <Button icon={<GitCommitIcon size={16} aria-hidden="true" />} href={commitPath} onClick={openCommit} disabled={busy || workspaceOwned}>Review &amp; commit</Button>
        {onRecheck && <Button icon={<ArrowClockwiseIcon size={16} aria-hidden="true" />} onClick={onRecheck} disabled={busy || workspaceOwned}>Recheck workspace</Button>}
      </div>
    </div>}
    {paused && <p className="warning-text">{paused}</p>}
    {actions}
    {repo.git && handoff && !workspaceOwned && <TicketWorkspaceDiff key={handoff.id} api={api} url={`/api/repos/${encodeURIComponent(repo.id)}/workspace-preview`} handoffId={handoff.id} busy={busy} />}
    {!run ? <p className="error-banner" role="alert">No recorded run matches this revision.</p> : <>
      <div className="run-evidence"><RunEvidence run={run} criteria={ticket.criteria} sectionClass="activity-section" /></div>
      <section className="activity-section"><h3><FolderIcon size={16} aria-hidden="true" />Recorded changes</h3>
        <pre className="transcript" tabIndex={0}>{run.changedFiles || (repo.git ? 'No changed-file summary recorded.' : 'Git change tracking is unavailable for this workspace.')}</pre>
        <Button icon={<ArrowSquareOutIcon size={16} aria-hidden="true" />} onClick={() => onRun(run.id)}>Open run details</Button>
      </section>
    </>}
  </section>;
}

function TicketWorkspaceDiff({ api, url, handoffId, busy }: { api: RequestApi; url: string; handoffId: string; busy: boolean }) {
  const [files, setFiles] = useState<WorkspaceReview['files']>();
  const [selected, setSelected] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const file = files?.find(item => item.path === selected) ?? files?.[0];

  async function load() {
    setLoading(true); setError(''); setFiles(undefined);
    try {
      const preview = await api<Pick<WorkspaceReview, 'files'>>(url, jsonRequest('POST', { handoffId }));
      setFiles(preview.files);
    } catch (cause) { setError(errorMessage(cause)); }
    finally { setLoading(false); }
  }

  return <section className="activity-section ticket-review-diff"><h3><CodeIcon size={16} aria-hidden="true" />Workspace diff</h3>
    <p className="muted">HEAD vs. workspace at load time. May include unrelated edits.</p>
    <div className="toolbar">
      <Button icon={<ArrowClockwiseIcon size={16} aria-hidden="true" />} loading={loading} disabled={busy} onClick={() => void load()}>{files ? 'Reload workspace diff' : 'Load workspace diff'}</Button>
      {file && <Select aria-label="Changed file" value={file.path} options={files?.map(item => ({ value: item.path, label: item.path }))} onChange={setSelected} />}
    </div>
    {error && <p className="error-banner" role="alert">{error}</p>}
    {files?.length === 0 && <p>No changed files found. Recheck to release the Git gate.</p>}
    {file && (file.blocked ? <p className="warning-text">{file.blocked}</p> : <>
      <p className="muted">{file.mode}{file.before === file.after && ' · No text changes'}</p>
      {file.before !== file.after && <WorkspaceDiff path={file.path} before={file.before ?? ''} after={file.after ?? ''} layout="unified" />}
    </>)}
  </section>;
}
