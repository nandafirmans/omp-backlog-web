import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Select } from 'antd';
import { ArrowLeftIcon, FolderPlusIcon, PlusIcon } from '@phosphor-icons/react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router';
import Status from '../../components/Status';
import type { TaskRequest } from '../../../shared/task-request';
import TicketEditor from '../tickets/TicketEditor';
import RunPanel from '../runs/RunPanel';
import FolderPicker from '../workspace/FolderPicker';
import { WorkspaceHandoff } from '../workspace/Workspace';
import { useWorkspaceActions, type WorkspaceProps } from '../workspace/useWorkspaceActions';
import TaskComposer from './TaskComposer';
import { taskList } from './taskList';
import { agentPath } from './ViewSwitch';

const clarification = (request: TaskRequest) => request.state === 'clarification' || !!request.needsDiscussion;
const requestPath = (request: TaskRequest) => `${agentPath(request.repoId)}${clarification(request) ? '/chat' : ''}?request=${encodeURIComponent(request.id)}`;

export default function AgentWorkspace({ chat, ...props }: WorkspaceProps & { chat: boolean }) {
  const { api, snapshot } = props;
  const { repoId, ticketId } = useParams();
  const [search, setSearch] = useSearchParams();
  const navigate = useNavigate();
  const [picking, setPicking] = useState(false);
  const requestId = search.get('request');
  const composing = search.has('new');
  const pendingSubmission = repoId && sessionStorage.getItem(`omp-task:${repoId}`);
  const selected = !!(ticketId || requestId || composing);
  const repo = snapshot.repos.find(item => item.id === repoId);
  const { busy, execute, workspaceOwned, recheckWorkspace, modalContext, toastContext } = useWorkspaceActions(props, repo);
  const rows = useMemo(() => taskList(snapshot).filter(row => !repoId || row.repo.id === repoId), [repoId, snapshot]);
  const row = rows.find(item => item.ticket.id === ticketId);
  const runs = row ? snapshot.runs.filter(item => item.repoId === repoId && item.ticketId === ticketId).sort((a, b) => b.started - a.started) : [];
  const run = runs.find(item => item.id === search.get('run')) ?? row?.run;
  const requests = snapshot.taskRequests ?? [];
  const request = requests.find(item => item.repoId === repoId && item.id === requestId);
  const source = ticketId && requests.find(item => item.repoId === repoId && item.state === 'published' && item.tickets.includes(ticketId));
  const pending = requests.filter(item => (!repoId || item.repoId === repoId) && item.state !== 'published');
  const listPath = agentPath(repoId);
  const pane = useRef<HTMLElement>(null);
  const addProject = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    pane.current?.closest('main')?.scrollTo({ top: 0 });
    if (selected) pane.current?.focus({ preventScroll: true });
  }, [repoId, ticketId, requestId, selected]);

  if (chat && repo) return <>{modalContext}{toastContext}<TicketEditor key={repo.id} repo={repo} api={api} execute={execute} busy={busy} runs={[]} onRun={id => void navigate(`/runs/${encodeURIComponent(id)}`)} assisted agentChat /></>;

  if ((repoId && !repo) || (ticketId && !row) || (requestId && !request)) return <section className="panel"><h1>Task unavailable</h1><Link to="/agent">Back to tasks</Link></section>;
  if (request && clarification(request)) return <Navigate replace to={requestPath(request)} />;
  if (request?.state === 'published' && request.tickets.length === 1) return <Navigate replace to={agentPath(repoId, request.tickets[0])} />;
  if (composing && repoId && !pendingSubmission) return <Navigate replace to={`${agentPath(repoId)}/chat`} />;

  function closePicker() {
    setPicking(false);
    requestAnimationFrame(() => addProject.current?.focus());
  }

  function group(label: string) {
    const tasks = rows.filter(item => item.group === label);
    const intake = pending.filter(item => ['clarification', 'failed'].includes(item.state) ? label === 'Needs you' : label === 'In progress');
    const count = tasks.length + intake.length;
    if (!count) return null;
    const title = <>{label} <span>{count}</span></>;
    const list = <ul>{intake.map(item => <li key={item.id}><Link aria-current={requestId === item.id ? 'page' : undefined} to={requestPath(item)}>
      <span>{snapshot.repos.find(project => project.id === item.repoId)?.name} <Status value={item.state} /></span><strong>{item.prompt}</strong>
      <small>{item.chatWorkspaceId ? 'Continue in chat' : item.error || item.questions[0] || (item.state === 'publishing' ? 'Saving tickets' : 'Preparing task')}</small>
    </Link></li>)}{tasks.map(item => <li key={item.key}><Link to={agentPath(item.repo.id, item.ticket.id)} aria-current={row === item ? 'page' : undefined}>
      <span>{item.repo.name} / {item.ticket.id}<Status value={item.ticket.status} /></span><strong>{item.ticket.title}</strong><small>{item.reason}</small>
    </Link></li>)}</ul>;
    return label === 'Done' ? <details key={label} open={row?.group === 'Done' || undefined}><summary>{title}</summary>{list}</details> : <section key={label}><h2>{title}</h2>{list}</section>;
  }

  return <div className={`agent-tasks${selected ? ' task-selected' : ''}`}>
    {modalContext}{toastContext}
    <header className="section-heading"><h1>Tasks</h1><div className="toolbar">
      {selected && <Button className="task-back" icon={<ArrowLeftIcon size={16} aria-hidden="true" />} onClick={() => void navigate(listPath)}>Back to tasks</Button>}
      {!!snapshot.repos.length && <Select aria-label="Project" value={repoId ?? ''} onChange={value => void navigate(composing && value ? `${agentPath(value)}/chat` : agentPath(value) + (composing ? '?new' : ''))} options={[{ value: '', label: 'All projects' }, ...snapshot.repos.map(project => ({ value: project.id, label: project.name }))]} />}
      <Button ref={addProject} icon={<FolderPlusIcon size={16} aria-hidden="true" />} onClick={() => setPicking(true)}>Add project</Button>
      {!!snapshot.repos.length && <Button icon={<PlusIcon size={16} aria-hidden="true" />} onClick={() => void navigate(repoId ? `${listPath}/chat` : `${listPath}?new`)}>New task</Button>}
    </div></header>
    {picking && <FolderPicker api={api} execute={execute} busy={busy} onClose={closePicker} onRegistered={closePicker} />}
    {!snapshot.repos.length ? <p className="panel">Add a project before submitting work.</p> : <>
    {snapshot.settings.paused && <p className="warning-text">New starts are paused globally. <Link to="/">Open scheduler controls</Link></p>}
    <div className="task-layout">
      <nav className="task-list" aria-label="Task list">
        {['Needs you', 'In progress', 'Queued', 'Done'].map(group)}
        {snapshot.repos.filter(project => (!repoId || repoId === project.id) && sessionStorage.getItem(`omp-task:${project.id}`)).map(project => <Link className="task-project" key={project.id} to={`${agentPath(project.id)}?new`}>Recover pending request for {project.name}</Link>)}
        {!rows.length && !pending.length && <p className="muted">No tasks yet.</p>}
      </nav>
      <section className="task-pane" ref={pane} tabIndex={-1} aria-label="Task details">
        {!repo ? <div className="panel"><h2>New task</h2><p className="muted">Choose a project to open chat.</p>{snapshot.repos.map(project => <Link className="task-project" key={project.id} to={`${agentPath(project.id)}/chat`}>{project.name}</Link>)}</div> : <>
          {repo.handoff && row?.ticket.status !== 'needs_review' && <WorkspaceHandoff repo={repo} tickets={rows.map(item => item.ticket)} busy={busy} workspaceOwned={workspaceOwned} recheckWorkspace={recheckWorkspace} />}
          {row ? <>
            <div className="task-next"><strong>{row.ticket.id}</strong> {row.reason}{repo.mode === 'paused' && <Link to={`/projects/${encodeURIComponent(repo.id)}`}>Project permissions</Link>}</div>
            {source && source.tickets.length > 1 && <div className="toolbar">Same request: {source.tickets.map(id => <Link key={id} to={agentPath(repoId, id)}>{id}</Link>)}</div>}
            <TicketEditor key={row.key} repo={repo} ticket={row.ticket} settings={snapshot.settings} api={api} execute={execute} busy={busy} runs={runs} workspaceOwned={workspaceOwned} onRecheck={() => void recheckWorkspace()} onRun={id => setSearch({ tab: 'run', run: id })}
              runPanel={run && <RunPanel key={run.id} run={run} ticket={row.ticket} repo={repo} api={api} execute={execute} busy={busy} requestTokens={source ? source.tokens : undefined} />} />
          </> : request || (composing && pendingSubmission) ? <TaskComposer key={`${repo.id}/${requestId}/${request?.attempt}`} repo={repo} request={request} requests={requests} api={api} execute={execute} busy={busy} /> : <div className="panel"><h2>Chat about a task</h2><p>Discuss the work before creating tickets.</p><Link to={`${agentPath(repo.id)}/chat`}>Open chat</Link></div>}
        </>}
      </section>
    </div>
    </>}
  </div>;
}
