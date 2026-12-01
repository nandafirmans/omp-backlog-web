import { useEffect, useRef, useState } from 'react';
import type { DragEvent } from 'react';
import { Button, Checkbox, Dropdown, Input, Modal, Popover, Segmented, Tag, Tooltip } from 'antd';
import { CircleIcon, ColumnsIcon, HandPalmIcon, DotsSixVerticalIcon, DotsThreeIcon, FolderIcon, ListBulletsIcon, MagnifyingGlassIcon, QuestionIcon, SealCheckIcon, SlidersHorizontalIcon, TrashIcon, TreeStructureIcon, WarningCircleIcon } from '@phosphor-icons/react';
import { Link, useNavigate } from 'react-router';
import type { Repo, Snapshot, Ticket } from '../server/contracts';
import type { RequestApi } from './Workspace';
import { boardGroups, canMoveTicket, dependentClosure, dropBefore, edgeScroll, groupFor, insertionOrder, sameBoardRevision, transitionFor } from './ticketBoard.ts';
import './TicketBoard.css';
import { requestReviewFeedback } from './reviewFeedback';
import { lifecycleLabels, lifecycleOwnsCompletion } from './lifecyclePresentation';

const activeStatuses: Ticket['status'][] = ['running', 'stopping', 'paused'];

interface Props {
  repo: Repo;
  tickets: Ticket[];
  snapshot: Snapshot;
  selectedId?: string;
  busy: boolean;
  api: RequestApi;
  execute: (notice: string, work: () => Promise<void>) => Promise<boolean>;
  onOpen: (element: HTMLAnchorElement) => void;
}

const statuses = boardGroups.flatMap(group => group.statuses);
const label = (status: string) => status.replaceAll('_', ' ');
const encode = encodeURIComponent;
const moveHelp = 'Drag a card to reorder or request a move. Use each card’s Actions menu for keyboard or touch moves. Ready and Done require confirmation.';
type DropTarget = { group: string; before?: string };

function targetBefore(column: Element, y: number, sourceId?: string) {
  const cards = Array.from(column.querySelectorAll<HTMLElement>('.ticket-list > li[data-ticket-id]'))
    .filter(card => card.dataset.ticketId !== sourceId)
    .map(card => {
      const { top, height } = card.getBoundingClientRect();
      return { id: card.dataset.ticketId!, top, height };
    });
  return dropBefore(cards, y);
}

export default function TicketBoard({ repo, tickets, snapshot, selectedId, busy, api, execute, onOpen }: Props) {
  const navigate = useNavigate();
  const [modal, modalContext] = Modal.useModal();
  const [layout, setLayout] = useState(() => localStorage.getItem('omp-ticket-layout') === 'list' ? 'list' : 'board');
  const [showEmpty, setShowEmpty] = useState(() => localStorage.getItem('omp-ticket-empty-columns') !== 'false');
  const [hidden, setHidden] = useState(() => (localStorage.getItem('omp-ticket-hidden') ?? '').split(',').filter(value => statuses.includes(value as Ticket['status'])));
  const [search, setSearch] = useState('');
  const [attentionFilter, setAttentionFilter] = useState<Ticket['status'] | null>(null);
  const [assistanceOnly, setAssistanceOnly] = useState(false);
  const [dragging, setDragging] = useState<Ticket | null>(null);
  const [over, setOver] = useState<DropTarget | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const latest = useRef({ tickets, snapshot });
  const locked = useRef(false);
  const dragSource = useRef<Ticket | null>(null);
  const controls = useRef(new Map<string, HTMLElement>());
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const surface = useRef<HTMLDivElement>(null);
  useEffect(() => { latest.current = { tickets, snapshot }; }, [tickets, snapshot]);
  useEffect(() => {
    localStorage.setItem('omp-ticket-layout', layout);
    localStorage.setItem('omp-ticket-empty-columns', String(showEmpty));
    localStorage.setItem('omp-ticket-hidden', hidden.join(','));
  }, [layout, showEmpty, hidden]);
  useEffect(() => {
    const source = dragging;
    if (!source) return;
    const dragged = source;
    let frame: number;
    function scroll() {
      const board = surface.current;
      const point = pointer.current;
      if (board && point) {
        const bounds = board.getBoundingClientRect();
        board.scrollLeft += edgeScroll(point.x, bounds.left, bounds.right);
        const column = document.elementFromPoint(point.x, point.y)?.closest('.kanban-column');
        const list = column?.querySelector<HTMLOListElement>('.ticket-list');
        if (list && board.contains(list)) {
          const rect = list.getBoundingClientRect();
          list.scrollTop += edgeScroll(point.y, rect.top, rect.bottom);
          const group = column?.getAttribute('data-board-group');
          if (column && group && (groupFor(dragged.status).id === group || transitionFor(dragged, group))) {
            const before = targetBefore(column, point.y, dragged.id);
            setOver(previous => previous?.group === group && previous.before === before ? previous : { group, before });
          }
        }
      }
      frame = requestAnimationFrame(scroll);
    }
    frame = requestAnimationFrame(scroll);
    return () => cancelAnimationFrame(frame);
  }, [dragging]);

  const disabled = busy || confirming;
  const assistanceIds = new Set(tickets.filter(ticket => snapshot.runs.find(run => run.id === ticket.runId)?.lifecycle?.phase === 'assistance').map(ticket => ticket.id));
  const matching = tickets.filter(ticket => (!assistanceOnly || assistanceIds.has(ticket.id)) && `${ticket.id} ${ticket.title}`.toLowerCase().includes(search.trim().toLowerCase()));
  const columns = boardGroups.map(group => ({ ...group, tickets: matching.filter(ticket => group.statuses.includes(ticket.status) && (assistanceOnly || !hidden.includes(ticket.status))) }));
  const showEmptyColumns = showEmpty && layout === 'board';
  const visibleColumns = matching.length === 0 && (search.trim() || assistanceOnly) ? [] : columns.filter(group => (assistanceOnly || group.statuses.some(status => !hidden.includes(status))) && (showEmptyColumns || group.tickets.length > 0 || !!dragging && !!transitionFor(dragging, group.id)));
  const hiddenCount = assistanceOnly ? 0 : matching.filter(ticket => hidden.includes(ticket.status)).length;
  const emptyCount = columns.filter(group => group.tickets.length === 0 && group.statuses.some(status => !hidden.includes(status))).length;
  const claimedRuns = snapshot.runs.filter(run => ['running', 'stopping', 'paused'].includes(run.status));
  const projectRuns = claimedRuns.filter(run => run.repoId === repo.id);

  function focusCard(id: string) {
    requestAnimationFrame(() => {
      const control = controls.current.get(id);
      if (control) control.focus({ preventScroll: true });
      else document.getElementById('ticket-board-region')?.focus({ preventScroll: true });
    });
  }

  async function move(source: Ticket, destination: string, before?: string) {
    if (disabled || locked.current) return;
    const current = latest.current.tickets.find(ticket => ticket.id === source.id);
    if (!sameBoardRevision(current, source) || !current || !canMoveTicket(current) || lifecycleOwnsCompletion(latest.current.snapshot.runs.find(run => run.id === current.runId))) {
      setAnnouncement('Ticket changed or is unavailable. Review its current state before moving it.');
      focusCard(source.id);
      return;
    }
    const sameGroup = groupFor(current.status).id === destination;
    const action = sameGroup ? 'reorder' : transitionFor(current, destination);
    if (!action) return;
    if ((action === 'retry' || action === 'approve') && (current.status === 'blocked' || latest.current.snapshot.runs.find(run => run.id === current.runId)?.status === 'blocked')) {
      setAnnouncement('Review and save recovery instructions on the blocked ticket before retrying. No move saved.');
      void navigate(`/projects/${encode(repo.id)}/tickets/${encode(current.id)}?tab=recovery`);
      return;
    }
    const order = insertionOrder(latest.current.tickets, current, destination, before);
    if (sameGroup && order === null) {
      setAnnouncement('Position unchanged. No queue changes saved.');
      focusCard(source.id);
      return;
    }
    locked.current = true;
    setConfirming(action !== 'reorder' && action !== 'unapprove');
    setAnnouncement('');
    try {
      let feedback: string | null = null;
      // Moving back to Draft only removes approval and holds the ticket, so it needs no confirmation.
      if (action !== 'reorder' && action !== 'unapprove') {
        const run = latest.current.snapshot.runs.find(run => run.id === current.runId && run.revision === current.revision);
        if (((action === 'done' || action === 'changes') && !run) || (action === 'done' && !run?.evidence.length)) {
          setAnnouncement('Current-revision run evidence is unavailable. Open the ticket to review it.');
          return;
        }
        const titles = { approve: 'Approve this revision for execution?', retry: 'Retry this ticket?', changes: 'Request changes and queue another run?', done: 'Accept evidence and mark Done?' };
        const consequences = {
          approve: 'Approves this exact revision. Execution may start when repository permissions, dependencies, and the global execution slot allow.',
          retry: current.status === 'interrupted' ? 'Review the previous transcript and partial filesystem changes first. Retrying starts a fresh session and may repeat actions. Partial changes are not rolled back.' : 'Resolve the blocker or inspect the failure first. Retrying approves this revision and may start another run; completed side effects are not rolled back.',
          changes: 'Requests another run for this revision. Execution may start when permissions, dependencies, and the execution slot allow.',
          done: 'Confirm every acceptance criterion has current-revision evidence and any visual or subjective requirements have been reviewed. Dependent tickets may become eligible to run.',
        };
        const confirmed = action === 'changes' ? !!(feedback = await requestReviewFeedback(modal, <p>{current.id} · {current.title}. {consequences.changes}</p>, () => focusCard(source.id))) : await modal.confirm({
          title: titles[action],
          width: 560,
          focusable: { autoFocusButton: 'cancel' },
          afterClose: () => focusCard(source.id),
          mask: { closable: false },
          okText: action === 'done' ? 'Yes, mark Done' : action === 'approve' ? 'Yes, approve revision' : 'Yes, retry reviewed ticket',
          cancelText: `No, keep ${label(current.status)}`,
          content: <div className="board-confirmation">
            <strong>{current.id} · {current.title}</strong>
            <p>{label(current.status)} → {destination === 'done' ? 'Done' : 'Ready'}</p>
            <p>{consequences[action]}</p>
            {action === 'done' && <><h3>Acceptance criteria</h3><ul>{current.criteria.map((criterion, index) => <li key={index}>{criterion}</li>)}</ul><h3>Recorded evidence</h3><ul>{run!.evidence.map((evidence, index) => <li key={index}>{evidence}</li>)}</ul><p>Need the full transcript? Choose No and open Review evidence on the card.</p></>}
            {action === 'retry' && <p>Not reviewed yet? Choose No and open this ticket’s run history first.</p>}
          </div>,
        });
        if (!confirmed) {
          setAnnouncement(`${current.id} unchanged; kept ${label(current.status)}.`);
          return;
        }
      }
      const success = await execute(action === 'reorder' ? `${current.id} queue position saved.` : action === 'unapprove' ? `${current.id} moved back to Draft and held. Approve it to queue it again.` : `${current.id}: ${action === 'done' ? 'reviewed revision marked Done' : 'Ready requested; execution permissions still apply'}.`, async () => {
        const latestTicket = latest.current.tickets.find(ticket => ticket.id === source.id);
        if (!sameBoardRevision(latestTicket, source) || !latestTicket || !canMoveTicket(latestTicket) || lifecycleOwnsCompletion(latest.current.snapshot.runs.find(run => run.id === latestTicket.runId))) throw new Error('Ticket or autonomous completion changed during confirmation. Review the current run and try again.');
        await api(`/api/tickets/${encode(repo.id)}/${encode(current.id)}/action`, { method: 'POST', body: JSON.stringify({ action, revision: current.revision, executionVersion: current.executionVersion ?? null, ...(order !== null ? { order } : {}), ...(feedback ? { feedback } : {}) }) });
      });
      if (!success) setAnnouncement(`${current.id} move was not confirmed saved. Review the error and current board before retrying.`);
    } finally {
      locked.current = false;
      setConfirming(false);
      focusCard(source.id);
    }
  }

  async function remove(source: Ticket) {
    if (disabled || locked.current) return;
    const tickets = latest.current.tickets.filter(ticket => !ticket.removed);
    const ids = dependentClosure(tickets, source.id);
    const doomed = tickets.filter(ticket => ids.includes(ticket.id));
    const owned = doomed.find(ticket => activeStatuses.includes(ticket.status));
    if (owned) { setAnnouncement(`${owned.id} is ${label(owned.status)}. Stop it before deleting ${source.id}.`); focusCard(source.id); return; }
    locked.current = true;
    setConfirming(true);
    try {
      const confirmed = await modal.confirm({
        title: <><TrashIcon size={16} aria-hidden="true" />{doomed.length > 1 ? `Delete ${source.id} and ${doomed.length - 1} dependent ticket${doomed.length > 2 ? 's' : ''}?` : `Delete ${source.id}?`}</>,
        width: 560,
        focusable: { autoFocusButton: 'cancel' },
        afterClose: () => focusCard(source.id),
        mask: { closable: false },
        okText: doomed.length > 1 ? `Yes, delete ${doomed.length} tickets` : 'Yes, delete ticket',
        okButtonProps: { danger: true },
        cancelText: 'No, keep tickets',
        content: <div className="board-confirmation">
          <p>Removes each ticket folder and its attachments from the repository. Run history is kept. This cannot be undone here.</p>
          <ol className="board-delete-list">{doomed.map(ticket => <li key={ticket.id}><span className="ticket-meta">{ticket.id}</span><span>{ticket.title}</span><small>{label(ticket.status)}{ticket.id === source.id ? '' : ` · depends on ${ticket.dependencies.filter(dep => ids.includes(dep)).join(', ')}`}</small></li>)}</ol>
        </div>,
      });
      if (!confirmed) { setAnnouncement(`${source.id} unchanged; nothing deleted.`); return; }
      await execute(`Deleted ${doomed.map(ticket => ticket.id).join(', ')}.`, async () => {
        await api(`/api/repos/${encode(repo.id)}/tickets/${encode(source.id)}`, { method: 'DELETE', body: JSON.stringify({ ids }) });
      });
    } finally {
      locked.current = false;
      setConfirming(false);
      focusCard(source.id);
    }
  }

  function clearDrag() {
    pointer.current = null;
    dragSource.current = null;
    setDragging(null);
    setOver(null);
  }

  function dragOver(event: DragEvent<HTMLElement>, group: string) {
    const source = dragSource.current;
    if (!source || disabled) return;
    pointer.current = { x: event.clientX, y: event.clientY };
    event.stopPropagation();
    const valid = groupFor(source.status).id === group || !!transitionFor(source, group);
    event.dataTransfer.dropEffect = valid ? 'move' : 'none';
    if (!valid) { setOver(null); return; }
    event.preventDefault();
    const before = targetBefore(event.currentTarget, event.clientY, source.id);
    setOver(previous => previous?.group === group && previous.before === before ? previous : { group, before });
  }

  function drop(event: DragEvent<HTMLElement>, group: string) {
    event.preventDefault();
    event.stopPropagation();
    const source = dragSource.current;
    const before = targetBefore(event.currentTarget, event.clientY, source?.id);
    clearDrag();
    if (source) void move(source, group, before);
  }

  return <section className="ticket-workspace" aria-label="Project tickets">
    {modalContext}
    <span id="board-move-help" hidden>{moveHelp}</span>
    <div className="board-toolbar">
      <Segmented aria-label="Ticket layout" value={layout} onChange={value => { clearDrag(); setLayout(value); }} options={[{ value: 'board', label: <Tooltip title="Board"><span className="view-label" aria-label="Board"><ColumnsIcon size={16} aria-hidden="true" /></span></Tooltip> }, { value: 'list', label: <Tooltip title="List"><span className="view-label" aria-label="List"><ListBulletsIcon size={16} aria-hidden="true" /></span></Tooltip> }]} />
      <Input className="ticket-search" aria-label="Search tickets" placeholder="Search by title or ID…" prefix={<MagnifyingGlassIcon size={16} aria-hidden="true" />} value={search} allowClear onChange={event => setSearch(event.target.value)} />
      <Tooltip title="Needs assistance"><Button aria-label={`Needs assistance · ${assistanceIds.size}`} aria-pressed={assistanceOnly} type={assistanceOnly ? 'primary' : 'default'} icon={<WarningCircleIcon size={16} aria-hidden="true" />} onClick={() => { clearDrag(); setAssistanceOnly(value => !value); setAttentionFilter(null); }}>{assistanceIds.size}</Button></Tooltip>
      <Popover trigger="click" placement="bottom" content={<p className="board-help-content">{moveHelp}</p>}>
        <Tooltip title="Move help"><Button aria-label="Move help" aria-describedby="board-move-help" icon={<QuestionIcon size={16} aria-hidden="true" />} /></Tooltip>
      </Popover>
      <Popover trigger="click" placement="bottomRight" title="Display" content={<div className="board-display">
        <Checkbox checked={showEmpty} onChange={event => setShowEmpty(event.target.checked)}>Show empty columns</Checkbox>
        <div className="display-statuses"><strong>Visible ticket statuses</strong>{statuses.map(status => <Checkbox key={status} checked={!hidden.includes(status)} onChange={event => setHidden(previous => event.target.checked ? previous.filter(value => value !== status) : [...previous, status])}><span className={`status-label status-dot-${status}`}><span aria-hidden="true" />{label(status)}</span><span className="display-count">{matching.filter(ticket => ticket.status === status).length}</span></Checkbox>)}</div>
        <Button type="link" onClick={() => { setShowEmpty(false); setHidden([]); setAttentionFilter(null); setAssistanceOnly(false); }}>Reset display</Button>
      </div>}><Tooltip title="Display"><Button className="display-button" aria-label={`Display${hiddenCount > 0 ? ` · ${hiddenCount} hidden` : ''}`} icon={<SlidersHorizontalIcon size={16} aria-hidden="true" />}>{hiddenCount > 0 ? hiddenCount : null}</Button></Tooltip></Popover>
    </div>
    {dragging && <p className="visually-hidden" role="status">Drop between cards in a highlighted column. Hold near an edge to scroll. Ready and Done require confirmation.</p>}
    <p className="board-announcement" role="status" aria-live="polite" aria-atomic="true">{announcement}</p>
    <div ref={surface} id="ticket-board-region" className={`ticket-surface ${layout === 'list' ? 'ticket-list-view' : 'kanban-board'}`} role="region" aria-label="Tickets grouped by workflow stage" aria-busy={busy} tabIndex={0} onDragOver={event => { if (dragSource.current) pointer.current = { x: event.clientX, y: event.clientY }; }} onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) pointer.current = null; }}>
      {visibleColumns.map(column => {
        const validDrop = !!dragging && (groupFor(dragging.status).id === column.id || !!transitionFor(dragging, column.id));
        const shownTickets = column.id === 'attention' && attentionFilter ? column.tickets.filter(ticket => ticket.status === attentionFilter) : column.tickets;
        return <section key={column.id} data-board-group={column.id} className={`kanban-column board-group-${column.id}${dragging ? validDrop ? ' can-drop' : ' cannot-drop' : ''}${over?.group === column.id && !over.before ? ' drop-at-end' : ''}`} aria-labelledby={`column-${column.id}`} onDragOver={event => dragOver(event, column.id)} onDrop={event => drop(event, column.id)} onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(null); }}>
          <div className="kanban-heading"><h2 id={`column-${column.id}`}>{column.label}</h2><span className="kanban-count">{column.tickets.length}</span></div>
          {column.id === 'active' && <p className="board-group-note">Agent-managed · paused work still holds the slot</p>}
          {column.id === 'draft' && repo.mode === 'automatic' && <p className="board-group-note">Automatic mode runs drafts without approval, except held ones</p>}
          {column.id === 'attention' && <div className="board-status-filters" aria-label="Filter attention statuses">{column.statuses.map(status => <button type="button" key={status} aria-pressed={attentionFilter === status} onClick={() => setAttentionFilter(previous => previous === status ? null : status)}>{label(status)} <span>{column.tickets.filter(ticket => ticket.status === status).length}</span></button>)}</div>}
                    <ol className="ticket-list">{shownTickets.map((value, index) => {
            const run = snapshot.runs.find(run => run.id === value.runId);
            const movable = canMoveTicket(value) && !lifecycleOwnsCompletion(run) && !disabled;
            const previous = shownTickets[index - 1];
            const next = shownTickets[index + 1];
            const afterNext = shownTickets[index + 2];
            const reason = value.error || run?.lifecycle?.exception || run?.blocker || run?.error;
            const details = `/projects/${encode(repo.id)}/tickets/${encode(value.id)}`;
            return <li key={value.id} data-ticket-id={value.id} className={`${dragging?.id === value.id ? 'is-dragging ' : ''}${over?.group === column.id && over.before === value.id ? 'drop-before' : ''}`}>
              <article className={`ticket-card board-ticket ${selectedId === value.id ? 'selected' : ''}`} aria-label={`${value.id}: ${value.title}, ${label(value.status)}`} draggable={movable && layout === 'board'} onDragStart={event => { if (!movable || (event.target as HTMLElement).closest('a, .board-card-actions')) { event.preventDefault(); return; } dragSource.current = value; setDragging(value); setAnnouncement(''); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', value.id); event.dataTransfer.setDragImage(event.currentTarget, 24, 24); }} onDragEnd={clearDrag}>
                <div className="board-card-top"><button type="button" className="board-drag-handle" disabled={!movable} aria-label={`Drag ${value.id}; use Actions for keyboard or touch moves`} aria-describedby="board-move-help" title={movable ? 'Drag to move; use Actions without dragging' : 'Unavailable while active, invalid, or saving'}><DotsSixVerticalIcon size={18} aria-hidden="true" /></button><span className="ticket-meta">{value.id}</span><Tag className={`badge status-${value.status}`}><CircleIcon size={8} weight="fill" aria-hidden="true" />{label(value.status)}</Tag><Dropdown trigger={['click']} menu={{ items: [
                    { key: 'ready', label: value.status === 'needs_review' ? 'Request changes → Ready' : 'Move to Ready…', disabled: disabled || lifecycleOwnsCompletion(run) || !transitionFor(value, 'ready'), onClick: () => void move(value, 'ready') },
                    { key: 'draft', label: 'Move back to Draft', disabled: disabled || !transitionFor(value, 'draft'), onClick: () => void move(value, 'draft') },
                    { key: 'done', label: 'Accept evidence → Done…', disabled: disabled || lifecycleOwnsCompletion(run) || !transitionFor(value, 'done'), onClick: () => void move(value, 'done') },
                    { type: 'divider' },
                    { key: 'up', label: 'Move up in column', disabled: !movable || !previous, onClick: () => void move(value, column.id, previous?.id) },
                    { key: 'down', label: 'Move down in column', disabled: !movable || !next, onClick: () => void move(value, column.id, afterNext?.id) },
                    { type: 'divider' },
                    { key: 'delete', danger: true, label: 'Delete…', disabled: disabled || activeStatuses.includes(value.status), onClick: () => void remove(value) },
                  ] }}><Button ref={element => { if (element) controls.current.set(value.id, element); else controls.current.delete(value.id); }} type="text" aria-label={`Actions for ${value.id}`} disabled={disabled} icon={<DotsThreeIcon size={20} aria-hidden="true" />} /></Dropdown></div>
                <Link draggable={false} className="board-ticket-title" aria-current={selectedId === value.id ? 'page' : undefined} onClick={event => onOpen(event.currentTarget)} to={details}><strong>{value.title || value.id}</strong></Link>
                <div className="board-ticket-details">
                  {run?.lifecycle && <Tag className={run.lifecycle.phase === 'assistance' ? 'attention' : ''}>{lifecycleLabels[run.lifecycle.phase]}</Tag>}
                  {value.removed && <small>Ticket file removed</small>}
                  {value.dependencies.length > 0 && <small className="meta-item"><TreeStructureIcon size={14} aria-hidden="true" />{value.dependencies.join(', ')}</small>}
                  {reason && <span className="ticket-error" title={reason}>{reason}</span>}
                  {value.status === 'interrupted' && <small className="warning-text">Partial changes may remain. Review before retrying.</small>}
                  {value.creationHold && value.status === 'draft' && <span className="permission-note meta-item"><HandPalmIcon size={14} aria-hidden="true" />Held</span>}
                  {['draft', 'ready'].includes(value.status) && value.approvedRevision === value.revision && <span className="permission-note meta-item"><SealCheckIcon size={14} aria-hidden="true" />Approved</span>}
                  {run?.lifecycle && <Link draggable={false} to={`/runs/${encode(run.id)}`} onClick={event => onOpen(event.currentTarget)}>Review lifecycle evidence</Link>}
                  {(run?.dialog || ['interrupted', 'blocked', 'failed', 'needs_review'].includes(value.status)) && <Link to={run?.dialog ? `/runs/${encode(run.id)}` : run?.status === 'blocked' ? `${details}?tab=recovery` : details} onClick={event => onOpen(event.currentTarget)}>{run?.dialog ? 'Answer needed' : value.status === 'interrupted' ? 'Review recovery' : value.status === 'blocked' ? 'View blocker' : value.status === 'failed' ? 'View error' : value.status === 'needs_review' ? 'Review evidence' : 'Open ticket'}</Link>}
                </div>
              </article>
            </li>;
          })}</ol>
          {shownTickets.length === 0 && <p className="kanban-empty">{validDrop ? 'Drop here to request a move' : column.tickets.length ? 'No tickets with this status. Select its filter again to show all.' : 'No tickets in this stage'}</p>}
          {dragging && !validDrop && <p className="board-group-note">{column.id === 'active' || column.id === 'attention' || column.id === 'review' ? 'Execution determines this stage' : 'No supported move from this ticket’s status'}</p>}
        </section>;
      })}
      {visibleColumns.length === 0 && <div className="board-empty"><FolderIcon size={32} weight="duotone" aria-hidden="true" /><h2>{tickets.length === 0 ? 'A clear board. A place to start.' : matching.length === 0 ? assistanceOnly ? 'No matching tickets need assistance' : 'No matching tickets' : 'All matching tickets are hidden'}</h2><p>{tickets.length === 0 ? 'Create a draft, describe the change, and define what done looks like.' : matching.length === 0 ? 'Clear the assistance filter or try another title or ticket ID.' : 'Open Display to reveal their statuses.'}</p>{tickets.length === 0 ? <Link to={`/projects/${encode(repo.id)}/tickets/new`}>Create your first ticket</Link> : <Button onClick={() => { setSearch(''); setHidden([]); setAttentionFilter(null); setAssistanceOnly(false); }}>Show all tickets</Button>}</div>}
    </div>
    <footer className="board-footer"><span>{matching.length} of {tickets.length} tickets{assistanceOnly && ' · Needs assistance only'}{hiddenCount > 0 && <span className="warning-text"> · {hiddenCount} hidden by Display</span>}{!showEmptyColumns && emptyCount > 0 && ` · ${emptyCount} empty columns hidden`}{attentionFilter && <> · Attention filtered: {label(attentionFilter)} <button className="board-clear-filter" type="button" onClick={() => setAttentionFilter(null)}>Clear</button></>}</span><span>{confirming ? 'Confirming move · no changes until Yes' : `${projectRuns.length ? projectRuns.map(run => `${run.ticketId} (${run.status})`).join(', ') : 'No active project run'} · ${claimedRuns.length}/${snapshot.settings.maxConcurrentTickets} global slots occupied (including paused/stopping)`}</span></footer>
  </section>;
}
