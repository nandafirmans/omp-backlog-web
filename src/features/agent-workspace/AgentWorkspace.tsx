import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Badge, Button, Drawer, Grid, Select, Tooltip } from 'antd';
import { ArrowLeftIcon, ArrowSquareOutIcon, FolderPlusIcon, KanbanIcon, SidebarSimpleIcon, TicketIcon } from '@phosphor-icons/react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router';
import Status from '../../components/Status';
import type { TaskRequest } from '../../../shared/task-request';
import type { ResponseOperation } from '../../../shared/agent-workspace-contracts';
import TicketEditor from '../tickets/TicketEditor';
import RunPanel from '../runs/RunPanel';
import FolderPicker from '../workspace/FolderPicker';
import { WorkspaceHandoff } from '../workspace/Workspace';
import { useWorkspaceActions, type WorkspaceProps } from '../workspace/useWorkspaceActions';
import TaskComposer from './TaskComposer';
import { taskList } from './taskList';
import { agentPath } from './ViewSwitch';

type Row = ReturnType<typeof taskList>[number];
const groups = ['Needs you', 'In progress', 'Queued', 'Done'] as const;
const lastProject = 'omp-agent-project';
const paneKey = 'omp-agent-pane';
const suggestions = ['Give me a tour of this codebase', 'Find bugs or rough edges worth fixing', 'Help me plan a new feature'];
const clarification = (request: TaskRequest) => request.state === 'clarification' || !!request.needsDiscussion;

function readPref(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function writePref(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* preference is optional */ }
}

/**
 * Chat-first Agent workspace: saved chats on the left, the conversation in the middle and a Work pane
 * (tickets grouped by what they need) on the right. Tickets open in the pane via `?ticket=` so the chat
 * never remounts. Classic keeps the board; both views share the same tickets, runs and scheduler.
 */
export default function AgentWorkspace(props: WorkspaceProps & { chat?: boolean }) {
  const { api, snapshot } = props;
  const { repoId, ticketId: pathTicket } = useParams();
  const [search, setSearch] = useSearchParams();
  const navigate = useNavigate();
  const screens = Grid.useBreakpoint();
  const mobile = screens.md === false;
  const [picking, setPicking] = useState(false);
  const [chatUnsaved, setChatUnsaved] = useState(false);
  // No saved choice: show the pane once the project has work to show.
  const [panePref, setPanePref] = useState(() => readPref(paneKey));
  const [mobilePane, setMobilePane] = useState(false);
  const ticketId = search.get('ticket') ?? undefined;
  const requestId = search.get('request');
  const repo = snapshot.repos.find(item => item.id === repoId);
  const { busy, execute, workspaceOwned, recheckWorkspace, modalContext, toastContext } = useWorkspaceActions(props, repo);
  const rows = useMemo(() => taskList(snapshot).filter(row => row.repo.id === repoId), [repoId, snapshot]);
  const row = rows.find(item => item.ticket.id === ticketId);
  const runs = row ? snapshot.runs.filter(item => item.repoId === repoId && item.ticketId === ticketId).sort((a, b) => b.started - a.started) : [];
  const run = runs.find(item => item.id === search.get('run')) ?? row?.run;
  const requests = snapshot.taskRequests ?? [];
  const request = requests.find(item => item.repoId === repoId && item.id === requestId);
  const legacyRequest = request && !clarification(request) && !request.chatWorkspaceId ? request : undefined;
  const pendingSubmission = repoId && search.has('new') && sessionStorage.getItem(`omp-task:${repoId}`);
  const pending = requests.filter(item => item.repoId === repoId && item.state !== 'published' && !item.chatWorkspaceId);
  const source = ticketId && requests.find(item => item.repoId === repoId && item.state === 'published' && item.tickets.includes(ticketId));
  const needsYou = rows.filter(item => item.group === 'Needs you').length + pending.filter(item => ['clarification', 'failed'].includes(item.state)).length;
  const paneOpen = panePref ? panePref === 'open' : rows.length > 0 || pending.length > 0;
  const showPane = !!(row || legacyRequest || pendingSubmission) || (mobile ? mobilePane : paneOpen);

  useEffect(() => { if (repoId && repo) writePref(lastProject, repoId); }, [repoId, repo]);

  function openTicket(id: string) {
    setSearch(current => {
      const next = new URLSearchParams(current);
      next.set('ticket', id); next.delete('run'); next.delete('tab');
      return next;
    });
  }

  function closeTicket() {
    setSearch(current => {
      const next = new URLSearchParams(current);
      for (const key of ['ticket', 'run', 'tab', 'request', 'new']) next.delete(key);
      return next;
    });
  }

  function togglePane() {
    if (showPane && (row || legacyRequest || pendingSubmission)) closeTicket();
    const next = !showPane;
    if (mobile) { setMobilePane(next); return; }
    setPanePref(next ? 'open' : 'closed');
    writePref(paneKey, next ? 'open' : 'closed');
  }

  const renderTickets = (operation: ResponseOperation) => <ul className="agent-ticket-cards" aria-label="Tickets from this reply">
    {operation.tickets.map(item => {
      const live = rows.find(candidate => candidate.ticket.id === item.id);
      return <li key={item.key}><button type="button" className={`agent-ticket-card${live?.group === 'Needs you' ? ' needs-you' : ''}`} aria-current={ticketId === item.id ? 'true' : undefined} onClick={() => openTicket(item.id)}>
        <TicketIcon size={16} aria-hidden="true" />
        <span className="agent-ticket-card-body"><strong>{item.id} · {live?.ticket.title ?? item.title ?? 'Ticket'}</strong><small>{live ? live.reason : 'Removed or unavailable'}</small></span>
        {live && <Status value={live.ticket.status} />}
      </button></li>;
    })}
  </ul>;

  // Deep links and older routes land on the chat with the ticket selected.
  if (pathTicket && repoId) return <Navigate replace to={agentPath(repoId, pathTicket)} />;
  if (props.chat && repoId) return <Navigate replace to={agentPath(repoId) + window.location.search} />;
  if (!repoId) {
    const remembered = snapshot.repos.find(item => item.id === readPref(lastProject)) ?? snapshot.repos[0];
    if (remembered) return <Navigate replace to={agentPath(remembered.id)} />;
    return <section className="panel agent-empty-projects">
      {modalContext}{toastContext}
      <h1>Agent</h1>
      <p>Add a project to start chatting with the agent.</p>
      <Button type="primary" icon={<FolderPlusIcon size={16} aria-hidden="true" />} onClick={() => setPicking(true)}>Add project</Button>
      {picking && <FolderPicker api={api} execute={execute} busy={busy} onClose={() => setPicking(false)} onRegistered={() => setPicking(false)} />}
    </section>;
  }
  if (!repo) return <section className="panel"><h1>Project unavailable</h1><Link to="/agent">Back to Agent</Link></section>;

  const groupList = (label: typeof groups[number]) => {
    const tasks = rows.filter(item => item.group === label);
    const intake = pending.filter(item => ['clarification', 'failed'].includes(item.state) ? label === 'Needs you' : label === 'In progress');
    const count = tasks.length + intake.length;
    if (!count) return null;
    const title = <>{label} <span>{count}</span></>;
    const list = <ul>
      {intake.map(item => <li key={item.id}><Link to={`${agentPath(repo.id)}?request=${encodeURIComponent(item.id)}`}>
        <span><Status value={item.state} /></span><strong>{item.prompt}</strong>
        <small>{item.error || item.questions[0] || (item.state === 'publishing' ? 'Saving tickets' : 'Preparing task')}</small>
      </Link></li>)}
      {tasks.map((item: Row) => <li key={item.key}><button type="button" aria-current={row === item ? 'true' : undefined} onClick={() => openTicket(item.ticket.id)}>
        <span>{item.ticket.id}<Status value={item.ticket.status} /></span><strong>{item.ticket.title}</strong><small>{item.reason}</small>
      </button></li>)}
    </ul>;
    return label === 'Done' ? <details key={label}><summary>{title}</summary>{list}</details> : <section key={label}><h3>{title}</h3>{list}</section>;
  };

  let paneBody: ReactNode;
  if (row) {
    paneBody = <>
      <div className="agent-pane-heading">
        <Tooltip title="All work"><Button type="text" aria-label="Back to all work" icon={<ArrowLeftIcon size={16} aria-hidden="true" />} onClick={closeTicket} /></Tooltip>
        <strong>{row.ticket.id}</strong>
        <Tooltip title="Open on the board"><Link className="agent-pane-classic" aria-label="Open on the board" to={`/projects/${encodeURIComponent(repo.id)}/tickets/${encodeURIComponent(row.ticket.id)}`}><ArrowSquareOutIcon size={16} aria-hidden="true" /></Link></Tooltip>
      </div>
      <div className="task-next">{row.reason}{repo.mode === 'paused' && <> · <Link to={`/projects/${encodeURIComponent(repo.id)}`}>Project permissions</Link></>}</div>
      {source && source.tickets.length > 1 && <div className="toolbar">Same request: {source.tickets.map(id => <Button key={id} type="link" onClick={() => openTicket(id)}>{id}</Button>)}</div>}
      <TicketEditor key={row.key} repo={repo} ticket={row.ticket} settings={snapshot.settings} api={api} execute={execute} busy={busy} runs={runs} workspaceOwned={workspaceOwned} onRecheck={() => void recheckWorkspace()}
        alsoUnsaved={chatUnsaved} onRun={id => setSearch(current => { const next = new URLSearchParams(current); next.set('tab', 'run'); next.set('run', id); return next; })}
        runPanel={run && <RunPanel key={run.id} run={run} ticket={row.ticket} repo={repo} api={api} execute={execute} busy={busy} requestTokens={source ? source.tokens : undefined} />} />
    </>;
  } else if (legacyRequest || pendingSubmission) {
    paneBody = <>
      <div className="agent-pane-heading"><Tooltip title="All work"><Button type="text" aria-label="Back to all work" icon={<ArrowLeftIcon size={16} aria-hidden="true" />} onClick={closeTicket} /></Tooltip><strong>Request</strong></div>
      <TaskComposer key={`${repo.id}/${requestId}/${request?.attempt}`} repo={repo} request={legacyRequest} requests={requests} api={api} execute={execute} busy={busy} />
    </>;
  } else {
    paneBody = <>
      <div className="agent-pane-heading"><strong>Work</strong><span className="muted">{repo.name}</span></div>
      <nav className="task-list agent-work-list" aria-label="Work in this project">
        {groups.map(groupList)}
        {!rows.length && !pending.length && <p className="muted">No tickets yet. Start work from a reply to see it here.</p>}
      </nav>
    </>;
  }

  const pane = <aside className="agent-work-pane" aria-label="Work">
    {snapshot.settings.paused && <p className="warning-text">New starts are paused globally. <Link to="/">Scheduler controls</Link></p>}
    {repo.handoff && row?.ticket.status !== 'needs_review' && <WorkspaceHandoff repo={repo} tickets={rows.map(item => item.ticket)} busy={busy} workspaceOwned={workspaceOwned} recheckWorkspace={recheckWorkspace} />}
    {paneBody}
  </aside>;

  const projectSwitch = <div className="agent-project-switch">
    <Select aria-label="Project" value={repo.id} onChange={value => void navigate(agentPath(value))} options={snapshot.repos.map(project => ({ value: project.id, label: project.name }))} />
    <Tooltip title="Add project"><Button aria-label="Add project" icon={<FolderPlusIcon size={16} aria-hidden="true" />} onClick={() => setPicking(true)} /></Tooltip>
  </div>;

  const headerActions = <div className="agent-chat-header-actions">
    {!mobile && <Tooltip title="Open the board"><Button type="text" aria-label="Open the board" icon={<KanbanIcon size={18} aria-hidden="true" />} onClick={() => void navigate(`/projects/${encodeURIComponent(repo.id)}`, { state: { landingView: 'Classic' } })} /></Tooltip>}
    <Tooltip title={showPane ? 'Hide work' : needsYou ? `${needsYou} need you` : 'Show work'}>
      <Badge dot={!showPane && needsYou > 0} offset={[-6, 6]}>
        <Button type="text" aria-label={showPane ? 'Hide work' : needsYou ? `Show work, ${needsYou} need you` : 'Show work'} aria-expanded={showPane} icon={<SidebarSimpleIcon size={18} mirrored aria-hidden="true" />} onClick={togglePane} />
      </Badge>
    </Tooltip>
  </div>;

  return <div className="agent-chat-page">
    {modalContext}{toastContext}
    {picking && <FolderPicker api={api} execute={execute} busy={busy} onClose={() => setPicking(false)} onRegistered={() => setPicking(false)} />}
    {mobile && <Drawer title={row ? row.ticket.title : 'Work'} placement="right" open={showPane} onClose={togglePane} size="100%" className="agent-work-drawer">{pane}</Drawer>}
    <TicketEditor key={repo.id} repo={repo} api={api} execute={execute} busy={busy} runs={[]} onRun={id => void navigate(`/runs/${encodeURIComponent(id)}`)} assisted agentChat
      onUnsavedChange={setChatUnsaved}
      chatSlots={{ sidebarTop: projectSwitch, headerActions, aside: !mobile && showPane ? pane : undefined, renderTickets, suggestions, greeting: `What should we build in ${repo.name}?` }} />
  </div>;
}
