import { useRef, useState } from 'react';
import { Button, message as toastApi, Modal, Select, Tag, Tooltip } from 'antd';
import { ArrowSquareOutIcon, ChatCircleDotsIcon, FolderIcon, GitCommitIcon, InfoIcon, LightningIcon, PauseIcon, PlayIcon, PlusIcon, RobotIcon, SealCheckIcon, ShieldCheckIcon, TicketIcon, XIcon } from '@phosphor-icons/react';
import { Link, useLinkClickHandler, useLocation, useNavigate, useParams } from 'react-router';
import type { Mode, Repo, Snapshot, Ticket } from '../../../shared/contracts';
import { isClaimed } from '../../../shared/contracts';
import TicketBoard from '../tickets/TicketBoard';
import WorkspaceCommit from '../commit/WorkspaceCommit';
import CompletionPolicy from './CompletionPolicy';
import { errorMessage } from '../../../shared/errors';
import { jsonRequest, type Execute, type RequestApi } from '../../lib/http';
import { reconcileWorkspace } from '../../lib/api';
import Status from '../../components/Status';
import RunControls from '../runs/RunControls';
import TicketEditor from '../tickets/TicketEditor';
import FolderPicker from './FolderPicker';
import SettingsPanel from './SettingsPanel';
import RunPanel from '../runs/RunPanel';
import DialogForm from '../runs/DialogForm';

interface Props { snapshot: Snapshot; api: RequestApi; refresh: () => Promise<void>; onError: (message: string) => void }
const encode = encodeURIComponent;
const modes: Record<Mode, string> = { paused: 'Paused', approved: 'Approved tickets only', automatic: 'Automatic' };
const modeIcons = { paused: PauseIcon, approved: ShieldCheckIcon, automatic: LightningIcon };
const modeOptions = (Object.entries(modes) as [Mode, string][]).map(([value, text]) => {
  const Icon = modeIcons[value];
  return { value, label: <span className="execution-mode-label"><Icon size={16} aria-hidden="true" />{text}</span> };
});
const queueStatuses: Ticket['status'][] = ['draft', 'ready', 'running', 'stopping', 'paused', 'blocked', 'needs_review', 'failed', 'interrupted', 'done'];

export default function Workspace({ snapshot, api, refresh, onError }: Props) {
  const { repoId, ticketId, runId } = useParams();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const newTicketPath = `/projects/${encode(repoId ?? '')}/tickets/new`;
  const openNewTicket = useLinkClickHandler<HTMLElement>(newTicketPath);
  const openAgentTicket = useLinkClickHandler<HTMLElement>(`${newTicketPath}/agent`);
  const openProjectPicker = useLinkClickHandler<HTMLElement>('/projects/new');
  const home = pathname === '/';
  const settingsView = pathname === '/settings';
  const picking = pathname === '/projects/new';
  const creating = !!repoId && pathname.endsWith('/tickets/new');
  const assisting = !!repoId && pathname.endsWith('/tickets/new/agent');
  const reviewing = !!repoId && pathname.endsWith('/review');
  const openReview = useLinkClickHandler<HTMLElement>(`/projects/${encode(repoId ?? '')}/review`);
  const [pending, setPending] = useState('');
  const [toast, toastContext] = toastApi.useMessage({ duration: 4, maxCount: 3 });
  const [modal, modalContext] = Modal.useModal();
  const [completionOpen, setCompletionOpen] = useState(false);
  const returnFocus = useRef<HTMLAnchorElement | null>(null);
  const newTicketLink = useRef<HTMLAnchorElement | null>(null);
  const repo = snapshot.repos.find(value => value.id === repoId);
  const tickets = snapshot.tickets.filter(value => value.repoId === repo?.id).sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  const ticket = tickets.find(value => value.id === ticketId);
  const selectedRun = snapshot.runs.find(value => value.id === runId);
  const claimedRuns = snapshot.runs.filter(value => isClaimed(value.status));
  const workspaceOwned = claimedRuns.some(run => run.repoId === repo?.id);
  const busy = !!pending;
  const queueSummaries = new Map<string, { total: number; counts: Partial<Record<Ticket['status'], number>> }>();
  for (const item of snapshot.tickets) {
    if (item.removed) continue;
    let summary = queueSummaries.get(item.repoId);
    if (!summary) { summary = { total: 0, counts: {} }; queueSummaries.set(item.repoId, summary); }
    summary.total++;
    summary.counts[item.status] = (summary.counts[item.status] ?? 0) + 1;
  }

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

  function setRunId(id: string) { void navigate(`/runs/${encode(id)}`); }

  async function changeMode(mode: Mode) {
    if (!repo || mode === repo.mode) return;
    if (mode === 'automatic' && !await modal.confirm({
      title: <><LightningIcon size={16} aria-hidden="true" />Enable automatic execution?</>,
      width: 480,
      content: <><p>Eligible tickets start without approval.</p><p>Commands run with your permissions. No sandbox.</p><p className="muted">Completion policy unchanged.</p></>,
      okText: 'Enable', cancelText: 'Cancel',
      okButtonProps: { icon: <LightningIcon size={16} aria-hidden="true" /> },
      cancelButtonProps: { icon: <XIcon size={16} aria-hidden="true" /> },
    })) return;
    await execute('Repository permission saved.', async () => { await api(`/api/repos/${encode(repo.id)}`, jsonRequest('PATCH', { mode })); });
  }

  const scheduler = <div className={`execution-strip${snapshot.settings.paused ? ' scheduler-paused' : ''}`} aria-label="Scheduler">
    <div><strong>{snapshot.settings.paused ? <PauseIcon size={16} aria-hidden="true" /> : <PlayIcon size={16} aria-hidden="true" />}Scheduler: {snapshot.settings.paused ? 'new starts paused' : 'following project permissions'}</strong><small>{claimedRuns.length}/{snapshot.settings.maxConcurrentTickets} slots in use · one run per project<Tooltip title="Slots include paused and stopping runs. Pausing new starts lets current runs continue."><Button type="text" size="small" aria-label="About scheduler slots" icon={<InfoIcon size={16} aria-hidden="true" />} /></Tooltip>{claimedRuns.length > snapshot.settings.maxConcurrentTickets && <span className="warning-text"> · Over capacity; no new starts until a slot frees</span>}</small></div>
    <Button icon={snapshot.settings.paused ? <PlayIcon size={16} aria-hidden="true" /> : <PauseIcon size={16} aria-hidden="true" />} disabled={busy} onClick={() => void execute(snapshot.settings.paused ? 'New starts enabled.' : 'All new starts paused. Current runs continue.', async () => { await api('/api/settings', jsonRequest('PATCH', { paused: !snapshot.settings.paused })); })}>{snapshot.settings.paused ? 'Allow new starts' : 'Pause all new starts'}</Button>
  </div>;

  return <>
    {modalContext}{toastContext}
    {claimedRuns.filter(run => run.id !== runId).map(run => <section key={run.id} className="active-run" aria-label={`Claimed run ${run.ticketId} in ${snapshot.repos.find(value => value.id === run.repoId)?.name ?? run.repoId}`}><div><Status value={run.status} /><strong>{snapshot.repos.find(value => value.id === run.repoId)?.name} / {run.ticketId}</strong>{run.dialog && <Tag className="attention">Answer needed</Tag>}</div><div className="toolbar"><Button icon={<ArrowSquareOutIcon size={16} aria-hidden="true" />} onClick={() => setRunId(run.id)}>Open run</Button><RunControls run={run} api={api} execute={execute} busy={busy} /></div>{run.dialog && <DialogForm key={run.dialog.id} dialog={run.dialog} runId={run.id} repoId={run.repoId} api={api} execute={execute} busy={busy} />}</section>)}
    <p className="operation-status" role="status" aria-live="polite">{pending ? 'Working...' : ''}</p>
    {home || picking ? <section className="home-view" aria-labelledby="home-heading">
      <div className="section-heading"><div><h1 id="home-heading">Projects</h1></div><Button type="primary" icon={<PlusIcon size={16} aria-hidden="true" />} href="/projects/new" onClick={openProjectPicker}>Add project</Button></div>
      {home && scheduler}
      {snapshot.repos.length ? <ul className="project-grid" aria-label="Projects">
        {snapshot.repos.map(project => {
          const summary = queueSummaries.get(project.id);
          return <li key={project.id}>
          <Link className="project-folder" to={`/projects/${encode(project.id)}`}>
            <FolderIcon className="project-folder-icon" size={30} weight="duotone" aria-hidden="true" />
            <strong>{project.name}</strong>
            <span className="path" title={project.path}>{project.path}</span>
            <span className="project-folder-meta"><span className="meta-item">{(() => { const ModeIcon = modeIcons[project.mode]; return <ModeIcon size={16} aria-hidden="true" />; })()}{modes[project.mode]}</span><span className="meta-item"><TicketIcon size={16} aria-hidden="true" />{summary?.total ?? 0} tickets</span></span>
            <span className="project-folder-meta"><span className="meta-item" title={project.completion?.mode === 'autonomous' ? 'Autonomous local commit & Done' : 'Human review'}>{project.completion?.mode === 'autonomous' ? <RobotIcon size={16} aria-hidden="true" /> : <SealCheckIcon size={16} aria-hidden="true" />}Completion: {project.completion?.mode === 'autonomous' ? 'Autonomous' : 'Human review'}</span></span>
            <span className="project-folder-meta"><span className="meta-item"><LightningIcon size={16} aria-hidden="true" />{claimedRuns.filter(run => run.repoId === project.id).map(run => `${run.ticketId} (${run.status})`).join(', ') || 'No active runs'}</span></span>
            {project.handoff && <span className="warning-text">Operator reconciliation required · new starts blocked</span>}
            <span className="project-queue" aria-label="Ticket status counts">{summary ? queueStatuses.map(status => summary.counts[status] ? <span key={status}><Status value={status} /> <span>{summary.counts[status]}</span></span> : null) : <span>No tickets</span>}</span>
          </Link>
          </li>;
        })}
      </ul> : <div className="panel empty-state"><FolderIcon className="project-folder-icon" size={40} weight="duotone" aria-hidden="true" /><h2>No projects yet</h2><p>Add a local folder to get started. New projects start paused.</p></div>}
    </section> : settingsView ? <SettingsPanel key="settings" settings={snapshot.settings} api={api} execute={execute} busy={busy} /> : repo ? <>
      {assisting ? <TicketEditor key={`agent-${repo.id}`} assisted repo={repo} api={api} execute={execute} busy={busy} onCreated={id => { void navigate(`/projects/${encode(repo.id)}/tickets/${encode(id)}`); }} onRun={setRunId} runs={[]} /> : reviewing ? <WorkspaceCommit key={repo.handoff?.id ?? 'none'} repo={repo} api={api} disabled={busy || workspaceOwned} onCommitted={refresh} /> : <>
      <header className="project-header">
        <div className="project-title"><h1 title={repo.path}>{repo.name}</h1><p className="execution-context">{repo.mode === 'paused' ? 'New starts paused. Current runs continue.' : repo.mode === 'approved' ? 'Only approved revisions may start. Dependencies and global capacity still apply.' : 'Automatic execution enabled. Eligible revisions may run without individual approval.'}{snapshot.settings.paused && ' Global scheduler also paused.'} {claimedRuns.length}/{snapshot.settings.maxConcurrentTickets} global slots occupied. One run per project.</p></div>
        <div className="project-controls">
          <div className="execution-control" title="Execution permission"><Select aria-label="Execution permission" popupMatchSelectWidth={280} disabled={busy} value={repo.mode} onChange={value => void changeMode(value)} options={modeOptions} /></div>
          <Tooltip title={`Completion: ${repo.completion?.mode === 'autonomous' ? 'Autonomous' : 'Human review'}`}><Button className="completion-policy-trigger" aria-label={`Completion: ${repo.completion?.mode === 'autonomous' ? 'Autonomous' : 'Human review'}`} icon={<SealCheckIcon size={16} aria-hidden="true" />} disabled={busy || !!ticketId || creating} onClick={() => setCompletionOpen(true)} /></Tooltip>
          <Button type="primary" className="new-ticket-link" ref={element => { newTicketLink.current = element instanceof HTMLAnchorElement ? element : null; }} href={newTicketPath} icon={<PlusIcon size={16} aria-hidden="true" />} onClick={event => { if (event.currentTarget instanceof HTMLAnchorElement) returnFocus.current = event.currentTarget; openNewTicket(event); }}>New ticket</Button>
          <Tooltip title="Create with agent"><Button href={`${newTicketPath}/agent`} aria-label="Create with agent" icon={<ChatCircleDotsIcon size={16} aria-hidden="true" />} onClick={openAgentTicket} /></Tooltip>
        </div>
      </header>
      {completionOpen && !ticketId && !creating && <CompletionPolicy key={`completion-${repo.id}`} repo={repo} settings={snapshot.settings} api={api} execute={execute} busy={busy} owned={snapshot.runs.some(run => run.repoId === repo.id && isClaimed(run.status))} onClose={() => setCompletionOpen(false)} />}
      {!repo.git && <p className="warning-text">Non-Git workspace. Git changed-file tracking is unavailable.</p>}
      {repo.handoff && <section className="workspace-handoff" aria-label="Workspace handoff">
        <div className="workspace-handoff-summary">
          <div className="workspace-handoff-message"><h2>New starts blocked</h2><p>{repo.handoff.files.length ? `Review workspace changes before the next ticket · ${repo.handoff.files.length} recorded ${repo.handoff.files.length === 1 ? 'path' : 'paths'}.` : 'Workspace inspection needs operator review before the next ticket.'}</p><p className="workspace-handoff-next">{handoffNextSteps(repo.handoff, tickets)}</p></div>
          <div className="toolbar workspace-handoff-actions"><Button href={`/projects/${encode(repo.id)}/review`} icon={<GitCommitIcon size={16} aria-hidden="true" />} onClick={openReview}>Review &amp; commit</Button><Button disabled={busy || workspaceOwned} onClick={() => void recheckWorkspace()}>Recheck workspace</Button></div>
        </div>
        <details className="workspace-handoff-details" key={repo.handoff.id}>
          <summary>Details &amp; recovery</summary>
          <div className="workspace-handoff-body"><p>{repo.handoff.reason}</p>{repo.handoff.runId && <Link to={`/runs/${encode(repo.handoff.runId)}`}>Review originating run</Link>}
            <ol><li>Review evidence and partial work. Preserve unrelated edits.</li><li>Use Review &amp; commit for an explicitly confirmed local commit, or reconcile in your terminal. No automatic commits, pushes, stashes, resets or file deletion.</li><li>When Git is clean outside <code>.omp-backlog/</code>, recheck above. Eligible queued tickets may then start under existing permissions. Marking a ticket Done does not clear this gate.</li></ol>
            {repo.handoff.files.length > 0 && <><h3>Recorded paths</h3><pre tabIndex={0} aria-label="Recorded workspace paths">{repo.handoff.files.map(file => JSON.stringify(file)).join('\n')}</pre></>}
          </div>
        </details>
      </section>}
      <TicketBoard key={repo.id} repo={repo} tickets={tickets} snapshot={snapshot} selectedId={ticket?.id} busy={busy} api={api} execute={execute} onOpen={element => { returnFocus.current = element; }} />
      <Modal className="ticket-modal" centered width={880} footer={null} title={creating ? 'New ticket' : ticket?.id ?? 'Ticket unavailable'} open={creating || !!ticketId} onCancel={() => { void navigate(`/projects/${encode(repo.id)}`); }} destroyOnHidden afterOpenChange={open => { if (!open) (returnFocus.current?.isConnected ? returnFocus.current : newTicketLink.current)?.focus({ preventScroll: true }); }}>
        {creating ? <TicketEditor key={`new-${repo.id}`} repo={repo} api={api} execute={execute} busy={busy} onCreated={id => { void navigate(`/projects/${encode(repo.id)}/tickets/${encode(id)}`); }} onRun={setRunId} runs={[]} /> : ticket ? <TicketEditor key={`${repo.id}-${ticket.id}`} repo={repo} ticket={ticket} tickets={tickets} settings={snapshot.settings} api={api} execute={execute} busy={busy} runs={snapshot.runs.filter(value => value.repoId === repo.id && value.ticketId === ticket.id).sort((a, b) => b.started - a.started)} onCreated={() => undefined} onRun={setRunId} workspaceOwned={workspaceOwned} onRecheck={() => void recheckWorkspace()} /> : ticketId ? <div className="empty-state"><h2>Ticket not found</h2><p>This ticket is not available in this project.</p><Link to={`/projects/${encode(repo.id)}`}>Return to board</Link></div> : null}
      </Modal>
      </>}
    </> : !selectedRun && <section className="panel empty-state"><h1>Page not found</h1><p>This project, run, or page is unavailable.</p><Link to="/">Return to projects</Link></section>}
    {selectedRun && <RunPanel key={selectedRun.id} run={selectedRun} ticket={snapshot.tickets.find(value => value.repoId === selectedRun.repoId && value.id === selectedRun.ticketId)} repo={snapshot.repos.find(value => value.id === selectedRun.repoId)} api={api} execute={execute} busy={busy} onClose={() => { void navigate(`/projects/${encode(selectedRun.repoId)}/tickets/${encode(selectedRun.ticketId)}`); }} />}
    {picking && <FolderPicker api={api} execute={execute} busy={busy} onClose={() => { void navigate('/'); }} onRegistered={id => { void navigate(`/projects/${encode(id)}`); }} />}
  </>;
}

/** One line telling the operator what is left before this gate clears. */
function handoffNextSteps(handoff: NonNullable<Repo['handoff']>, tickets: Ticket[]) {
  if (handoff.continueTicketId) return `${handoff.continueTicketId} is queued again: its next run continues on these changes. Other tickets wait for commit and recheck.`;
  const waiting = tickets.filter(ticket => ticket.status === 'needs_review').map(ticket => ticket.id);
  const commit = handoff.files.length ? 'Commit or reconcile the changes, then recheck.' : 'Restore Git access, then recheck.';
  return waiting.length ? `Next: review ${waiting.join(', ')} (accept Done or request changes). ${commit}` : `Next: ${commit[0].toLowerCase()}${commit.slice(1)}`;
}
