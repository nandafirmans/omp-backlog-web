import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Button, Modal, Segmented, Tabs, Tag, Tooltip } from 'antd';
import { ArrowClockwiseIcon, ArrowCounterClockwiseIcon, ArrowDownIcon, ArrowSquareOutIcon, ArrowUpIcon, ChatCircleDotsIcon, CheckCircleIcon, ClockCounterClockwiseIcon, CodeIcon, CopyIcon, DownloadSimpleIcon, EyeIcon, FileTextIcon, FloppyDiskIcon, GaugeIcon, GitBranchIcon, InfoIcon, ListChecksIcon, PaperclipIcon, PencilSimpleIcon, SealCheckIcon, TreeStructureIcon, WarningCircleIcon } from '@phosphor-icons/react';
import { Link, useBlocker, useSearchParams } from 'react-router';
import type { Repo, RunSummary, Settings, Ticket } from '../../../shared/contracts';
import { isClaimed } from '../../../shared/contracts';
import { attachmentReference } from '../../lib/attachments';
import type { AttachmentReference, StagedAttachment } from '../../lib/attachments';
import MarkdownEditor from '../../components/MarkdownEditor';
import AgentTicketDraft, { type ChatSlots } from '../agent-draft/AgentTicketDraft';
import Markdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { requestReviewFeedback } from '../../lib/reviewFeedback';
import BlockedRecovery from './BlockedRecovery';
import TicketExecution from './TicketExecution';
import TicketReview from './TicketReview';
import { lifecycleLabels, lifecycleOwnsCompletion } from '../../lib/lifecyclePresentation';
import { errorMessage } from '../../../shared/errors';
import { ticketsApi } from '../../lib/api';
import Status from '../../components/Status';
import type { Execute, RequestApi } from '../../lib/http';

const encode = encodeURIComponent;
const RichMarkdownEditor = lazy(() => import('../../components/RichMarkdownEditor'));

interface EditorProps { repo: Repo; ticket?: Ticket; tickets?: Ticket[]; settings?: Settings; api: RequestApi; execute: Execute; busy: boolean; runs: RunSummary[]; onCreated?: (id: string) => void; onRun: (id: string) => void; assisted?: boolean; agentChat?: boolean; workspaceOwned?: boolean; onRecheck?: () => void; runPanel?: ReactNode; chatSlots?: ChatSlots; onUnsavedChange?: (unsaved: boolean) => void; alsoUnsaved?: boolean }
type TicketPublication = { publicationId: string; workspaceId: string; reviewId: string; reviewVersion: number; proposalSetId: string | null; sourcePlanRevisionId: string | null; taskKey: string; dependencies: string[]; originalRevision: string | null };
const template = '---\nid: T001\ntitle: \ndepends_on: []\n---\n\n[What to change and where.]\n\n[Constraints or reference, if needed.]\n\nDone when:\n- [Observable result.]\n- [How to verify it.]\n';

export default function TicketEditor({ repo, ticket, tickets = [], settings, api, execute, busy, runs, onCreated, onRun, assisted = false, agentChat = false, workspaceOwned = false, onRecheck, runPanel, chatSlots, onUnsavedChange, alsoUnsaved = false }: EditorProps) {
  const [search, setSearch] = useSearchParams();
  const [draft, setDraft] = useState(ticket?.markdown ?? template);
  const latestDraft = useRef(draft);
  useEffect(() => { latestDraft.current = draft; }, [draft]);
  const [base, setBase] = useState({ markdown: ticket?.markdown ?? template, revision: ticket?.revision ?? '' });
  const [preview, setPreview] = useState(false);
  const [editing, setEditing] = useState(!ticket);
  const [conflict, setConflict] = useState('');
  const [attachment, setAttachment] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [stagedCount, setStagedCount] = useState(0);
  const [draftFiles, setDraftFiles] = useState<{ name: string; file: File }[]>([]);
  const [agentDirty, setAgentDirty] = useState(false);
  const [recoveryDirty, setRecoveryDirty] = useState(false);
  const [executionDirty, setExecutionDirty] = useState(false);
  const [agentBusy, setAgentBusy] = useState(false);
  const [attachmentUrls, setAttachmentUrls] = useState<Record<string, string>>({});
  const [publications, setPublications] = useState<TicketPublication[]>([]);
  const [publicationError, setPublicationError] = useState('');
  const staged = useRef<StagedAttachment[]>([]);
  const serverTicket = useRef(ticket);
  const [knownRevisions, setKnownRevisions] = useState(() => new Set(ticket ? [ticket.revision] : []));
  const [hasServerTicket, setHasServerTicket] = useState(Boolean(ticket));
  const uploadTask = useRef<Promise<void> | null>(null);
  const createAttempt = useRef<{ markdown: string; previousIds: Set<string> } | null>(null);
  const alive = useRef(true);
  const [modal, modalContext] = Modal.useModal();
  const stale = !!ticket && !uploading && !knownRevisions.has(ticket.revision);
  const dirty = draft !== base.markdown;
  const actionsBusy = busy || uploading || stagedCount > 0 || executionDirty;
  const savedNavigation = useRef(false);
  const editorBusy = busy || agentBusy;
  const unsaved = (!assisted && dirty) || recoveryDirty || executionDirty || agentDirty || agentBusy || stagedCount > 0 || (!ticket && hasServerTicket);
  // React Router honours only the newest blocker, so a sibling editor's unsaved state is folded in via alsoUnsaved.
  useEffect(() => { onUnsavedChange?.(unsaved); }, [unsaved, onUnsavedChange]);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => (unsaved || alsoUnsaved) && !savedNavigation.current && currentLocation.pathname !== nextLocation.pathname);
  const working = !!ticket && isClaimed(ticket.status);
  const path = ticket ? `/api/repos/${encode(ticket.repoId)}/tickets/${encode(ticket.id)}` : '';
  const attachmentBase = path ? `${path}/attachments/` : '';
  const currentRun = runs.find(run => run.id === ticket?.runId);
  const blockedRun = currentRun?.status === 'blocked' ? currentRun : undefined;
  const reviewRun = currentRun?.revision === ticket?.revision ? currentRun : undefined;
  const awaitingReview = ticket?.status === 'needs_review';
  const reviewAvailable = awaitingReview || (ticket?.status === 'done' && !!reviewRun && !reviewRun.lifecycle);
  const defaultTab = reviewAvailable ? 'review' : runPanel ? blockedRun ? 'recovery' : 'run' : 'requirements';
  const tab = search.get('tab');
  const activeTab = tab === 'requirements' || tab === 'execution' || tab === 'activity' || (tab === 'recovery' && blockedRun) || (tab === 'run' && runPanel) ? tab : defaultTab;
  function selectTab(key: string) {
    const next = new URLSearchParams(search);
    if (key === defaultTab) next.delete('tab');
    else next.set('tab', key);
    setSearch(next, { replace: true });
  }
  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    void api<TicketPublication[]>(`${path}/publications`).then(value => { if (!cancelled) setPublications(value); }).catch(cause => { if (!cancelled) setPublicationError(errorMessage(cause)); });
    return () => { cancelled = true; };
  }, [api, path]);

  useEffect(() => {
    alive.current = true;
    const files = staged.current;
    return () => {
      alive.current = false;
      for (const file of files) if (file.objectUrl) URL.revokeObjectURL(file.objectUrl);
    };
  }, []);

  function acceptRevision(saved: Ticket) {
    serverTicket.current = saved;
    if (alive.current) {
      setKnownRevisions(previous => previous.has(saved.revision) ? previous : new Set(previous).add(saved.revision));
      setHasServerTicket(true);
      setBase({ markdown: saved.markdown, revision: saved.revision });
    }
  }

  async function recoverUpload(file: StagedAttachment, before: Ticket): Promise<Ticket | undefined> {
    const current = await ticketsApi.find(api, repo.id, before.id);
    const alreadyKnown = before.attachments.some(value => value.name === file.name);
    if (!current || current.markdown !== before.markdown || current.attachments.length !== before.attachments.length + (alreadyKnown ? 0 : 1)) return;
    if (!before.attachments.every(old => current.attachments.some(value => value.name === old.name && value.hash === old.hash))) return;
    const uploaded = current.attachments.find(value => value.name === file.name);
    if (!uploaded || uploaded.size !== file.file.size) return;
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.file.arrayBuffer())), byte => byte.toString(16).padStart(2, '0')).join('');
    return uploaded.hash === hash ? current : undefined;
  }

  function flushUploads(): Promise<void> {
    if (uploadTask.current) return uploadTask.current;
    if (!serverTicket.current || !staged.current.some(file => !file.uploaded)) return Promise.resolve();
    setUploading(true); setUploadError('');
    const task = (async () => {
      for (const file of staged.current) {
        if (file.uploaded || !alive.current) continue;
        const before = serverTicket.current!;
        if (before.attachments.some(value => value.name === file.name)) {
          const recovered = await recoverUpload(file, before);
          if (!recovered) throw new Error(`Attachment ${file.name} does not match the pasted file. Preserve your draft and reconcile the attachment.`);
          file.uploaded = true; acceptRevision(recovered);
          if (alive.current) setStagedCount(staged.current.filter(value => !value.uploaded).length);
          continue;
        }
        const data = new FormData();
        data.set('file', file.file, file.name);
        data.set('revision', before.revision);
        let saved: Ticket;
        try {
          saved = await ticketsApi.attach(api, repo.id, before.id, data);
        } catch (cause) {
          // A disconnected response may still have committed. Confirm its exact bytes before retrying.
          const recovered = await recoverUpload(file, before).catch(() => undefined);
          if (!recovered) throw cause;
          saved = recovered;
        }
        if (saved.markdown !== before.markdown || saved.attachments.length !== before.attachments.length + 1 || !before.attachments.every(old => saved.attachments.some(value => value.name === old.name && value.hash === old.hash)) || !saved.attachments.some(value => value.name === file.name)) throw new Error('Requirements changed during upload. Your draft and staged files are preserved; reconcile before retrying.');
        file.uploaded = true;
        acceptRevision(saved);
        if (alive.current) setStagedCount(staged.current.filter(value => !value.uploaded).length);
      }
    })().catch(cause => {
      if (alive.current) setUploadError(`${errorMessage(cause)} Your Markdown and pasted files are preserved. Reconcile any external changes, then retry uploads.`);
      throw cause;
    }).finally(() => {
      uploadTask.current = null;
      if (alive.current) setUploading(false);
    });
    uploadTask.current = task;
    return task;
  }

  async function uploadFiles(files: File[]): Promise<AttachmentReference[]> {
    if (editorBusy || ticket?.removed) throw new Error('Attachments are unavailable while the ticket or drafting agent is busy or missing.');
    if (stale) throw new Error('A newer revision is available. Your draft is preserved; reconcile it before pasting attachments.');
    // Validate the entire paste before staging anything; rejected files never become Markdown references.
    const references = files.map(file => ({ ...attachmentReference(file), file, uploaded: false } as StagedAttachment));
    const total = (serverTicket.current?.attachments.reduce((sum, file) => sum + file.size, 0) ?? 0)
      + staged.current.filter(file => !file.uploaded).reduce((sum, file) => sum + file.file.size, 0)
      + files.reduce((sum, file) => sum + file.size, 0);
    if (total > 50 * 1024 * 1024) throw new Error('Ticket attachments exceed the 50 MiB limit.');
    const count = (serverTicket.current?.attachments.length ?? 0) + staged.current.filter(file => !file.uploaded).length + references.length;
    if (count > 100) throw new Error('At most 100 attachments are permitted per ticket.');
    for (const reference of references) {
      if (/\.(png|jpe?g|gif|webp)$/i.test(reference.name)) reference.objectUrl = URL.createObjectURL(reference.file);
      staged.current.push(reference);
    }
    setAttachmentUrls(Object.fromEntries(staged.current.filter(file => file.objectUrl).map(file => [file.url, file.objectUrl!])));
    setStagedCount(staged.current.filter(file => !file.uploaded).length);
    setDraftFiles(staged.current.map(({ name, file }) => ({ name, file })));
    setUploadError('');
    if (ticket) void flushUploads().catch(() => undefined);
    return references;
  }

  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft || editorBusy || uploading) return;
    const submitted = draft;
    await execute(ticket ? 'Ticket saved. Revision permissions refreshed.' : 'Ticket created. Repository permission still applies.', async () => {
      try {
        if (!ticket && !serverTicket.current) {
          if (!createAttempt.current) {
            const tickets = await ticketsApi.list(api, repo.id);
            createAttempt.current = { markdown: submitted, previousIds: new Set(tickets.map(value => value.id)) };
          } else {
            const tickets = await ticketsApi.list(api, repo.id);
            const attempt = createAttempt.current;
            const created = tickets.find(value => !attempt.previousIds.has(value.id) && value.markdown === attempt.markdown);
            if (created) acceptRevision(created);
          }
          if (!serverTicket.current) {
            const saved = await ticketsApi.create(api, repo.id, createAttempt.current.markdown);
            acceptRevision(saved);
          }
        }
        await flushUploads();
        const current = serverTicket.current!;
        const saved = ticket || current.markdown !== submitted
          ? await ticketsApi.update(api, repo.id, current.id, { markdown: submitted, revision: current.revision })
          : current;
        acceptRevision(saved);
        setDraft(value => value === submitted ? saved.markdown : value); setConflict('');
        if (!ticket && latestDraft.current === submitted) { savedNavigation.current = true; onCreated?.(saved.id); }
      } catch (cause) {
        if (!serverTicket.current && typeof cause === 'object' && cause !== null && 'status' in cause && typeof cause.status === 'number' && cause.status >= 400 && cause.status < 500) createAttempt.current = null;
        if (typeof cause === 'object' && cause !== null && 'status' in cause && cause.status === 409) setConflict('This save conflicted with a newer revision. Your draft is preserved below. Copy it before loading the current file, then reconcile the changes.');
        throw cause;
      }
    });
  }

  async function loadCurrentVersion() {
    const identity = ticket ?? serverTicket.current;
    if (!identity) return;
    if (dirty && !await modal.confirm({ title: 'Replace unsaved draft?', content: 'Replace your unsaved editor contents with the current file? Copy or download your draft first.', okText: 'Load current version', cancelText: 'Keep draft', okButtonProps: { danger: true } })) return;
    await execute('Current revision loaded. Staged attachments preserved.', async () => {
      const current = await ticketsApi.find(api, repo.id, identity.id);
      if (!current || current.removed) throw new Error('Ticket file is missing. Restore it before reconciling this draft.');
      setDraft(current.markdown);
      acceptRevision(current);
      setConflict('');
    });
  }

  async function action(value: 'approve' | 'retry' | 'done' | 'changes' | 'reorder', order?: number) {
    if (!ticket || uploading || stagedCount > 0) return;
    if ((value === 'done' || value === 'changes') && lifecycleOwnsCompletion(currentRun)) return;
    if (value === 'retry' && ticket.status === 'interrupted' && !await modal.confirm({ title: 'Retry interrupted run?', content: 'Have you reviewed this interrupted run and its partial filesystem changes? Retrying starts a fresh session and may repeat actions.', okText: 'Retry reviewed run', cancelText: 'Cancel' })) return;
    if (value === 'done' && !await modal.confirm({ title: 'Mark this revision Done?', content: 'Confirm every acceptance criterion has revision-bound evidence and any visual or subjective requirements have been reviewed.', okText: 'Mark revision Done', cancelText: 'Keep in review' })) return;
    const feedback = value === 'changes' ? await requestReviewFeedback(modal, <p>{ticket.id}: describe the missing behavior or evidence.</p>) : undefined;
    if (feedback === null) return;
    await execute(value === 'done' ? 'Reviewed revision marked Done.' : `Ticket ${value} recorded.`, async () => { await ticketsApi.action(api, ticket.repoId, ticket.id, { action: value, revision: ticket.revision, executionVersion: ticket.executionVersion ?? null, ...(order !== undefined ? { order } : {}), ...(feedback ? { feedback } : {}) }); });
  }

  const ticketForm = editing && <form onSubmit={event => void save(event)}>
      {!ticket && !assisted && <details className="import-options"><summary>Import existing Markdown</summary><label className="import-draft">Markdown file<input type="file" disabled={editorBusy} accept=".md,.markdown,.txt,text/plain,text/markdown" onChange={event => { const file = event.target.files?.[0]; if (!file) return; void file.text().then(text => { setDraft(text); setConflict(''); }).catch(cause => setConflict(errorMessage(cause))); event.target.value = ''; }} /><small>Explicit import only. Existing BACKLOG.md is never rewritten. Use a unique frontmatter id/title, describe what to change, and add Done when: bullets with observable results and how to verify them.</small></label></details>}
      <div className="editor-tabs"><Segmented aria-label="Ticket view" options={[{ value: 'Markdown', label: <Tooltip title="Markdown"><span className="view-label"><CodeIcon size={16} aria-hidden="true" /><span className="visually-hidden">Markdown</span></span></Tooltip> }, { value: 'Preview', label: <Tooltip title="Preview"><span className="view-label"><EyeIcon size={16} aria-hidden="true" /><span className="visually-hidden">Preview</span></span></Tooltip> }]} value={preview ? 'Preview' : 'Markdown'} onChange={value => setPreview(value === 'Preview')} /><span className={dirty ? 'warning-text status-note' : 'muted status-note'}>{dirty ? <WarningCircleIcon size={16} aria-hidden="true" /> : <CheckCircleIcon size={16} aria-hidden="true" />}{dirty ? 'Unsaved changes' : 'No unsaved changes'}</span></div>
      {preview ? <div className="ticket-preview"><Suspense fallback={<p role="status" aria-live="polite">Loading editable Preview… Your Markdown is preserved.</p>}><RichMarkdownEditor value={draft} onChange={setDraft} disabled={editorBusy} onUpload={uploadFiles} attachmentBase={attachmentBase} attachmentUrls={attachmentUrls} /></Suspense></div> : <MarkdownEditor label="Ticket Markdown" value={draft} onChange={setDraft} repoId={repo.id} api={api} disabled={editorBusy} onUpload={uploadFiles} />}
      <div className="attachment-paste-status" aria-live="polite">
        <p className="muted" role="status">{uploading ? `Uploading pasted attachments… ${stagedCount} remaining. Keep editing; your Markdown is not saved automatically.` : stagedCount ? `${stagedCount} pasted attachment${stagedCount === 1 ? '' : 's'} ${hasServerTicket ? 'waiting to upload' : 'staged in this tab until Create ticket'}.` : 'Paste images or supported files directly into Markdown or Preview to attach them.'}</p>
        {uploadError && <div className="error-banner" role="alert"><p>{uploadError}</p>{hasServerTicket && <Button icon={<ArrowClockwiseIcon size={16} aria-hidden="true" />} disabled={busy || uploading || stale} onClick={() => void flushUploads().catch(() => undefined)}>Retry uploads</Button>}</div>}
      </div>
      <div className="toolbar editor-actions"><Button icon={<FloppyDiskIcon size={16} aria-hidden="true" />} type="primary" htmlType="submit" className="primary" disabled={editorBusy || uploading || !!ticket?.removed || !draft}>{ticket ? 'Save revision' : hasServerTicket ? 'Finish creating ticket' : 'Create ticket'}</Button><Tooltip title="Every uploaded file needs a Markdown link or image with a descriptive purpose label or title before execution. Explain what screenshots demonstrate, including viewport and acceptable differences. Purpose quality remains part of human review."><Button type="text" aria-label="About attachment purpose labels" icon={<InfoIcon size={16} aria-hidden="true" />} /></Tooltip><small>Explicit save only. Edits never silently replace an active run's instructions.</small></div>
    </form>;
  return <div className={assisted ? 'panel editor-panel agent-creation-page' : 'panel editor-panel'}>
    {modalContext}
    <Modal title="Leave unsaved changes?" open={blocker.state === 'blocked'} okText="Leave page" cancelText="Keep editing" onOk={() => blocker.state === 'blocked' && blocker.proceed()} onCancel={() => blocker.state === 'blocked' && blocker.reset()}><p>Unsaved editor changes and unsubmitted tab-local attachments will be lost. Saved conversations and accepted ticket-creation operations remain available; leaving does not cancel accepted work.</p></Modal>
    {assisted ? <h1 className="visually-hidden">{agentChat ? 'Project chat' : 'Create with Agent'}</h1> : <div className="section-heading"><div>{ticket && <p className="ticket-reference">Revision {ticket.revision.slice(0, 10)}</p>}<h2>{ticket ? ticket.title : 'Describe the change'}</h2></div>{ticket && <div className="ticket-states"><Status value={ticket.status} />{blockedRun?.lifecycle?.phase === 'assistance' && <Tag className="attention">{lifecycleLabels.assistance}</Tag>}</div>}</div>}
    {ticket?.removed && <p className="error-banner" role="alert">Ticket file is missing. Restore its file in the repository before taking action.</p>}
    {ticket?.error && <p className="error-banner" role="alert">{ticket.error}</p>}
    {ticket?.creationHold && <p className="notice" role="status">Held from execution, including Automatic mode. Approve this revision to release the hold. Existing project permissions, pauses and dependency gates still apply.</p>}
    {stale && <div className="notice"><div><h3>Requirements changed{working ? ' during execution' : ' outside this editor'}.</h3><p>Your editor has not been overwritten. The current run keeps its immutable revision; changed requirements require new approval.</p></div></div>}
    {(stale || conflict) && <div className="conflict-box" role="alert"><p>{conflict || 'A newer ticket or attachment revision is available. Preserve your draft and reconcile before saving.'}</p><div className="toolbar"><Button icon={<CopyIcon size={16} aria-hidden="true" />} onClick={() => { void navigator.clipboard.writeText(draft).catch(() => setConflict('Clipboard unavailable. Select and copy the Markdown from the editor before loading the current version.')); }}>Copy my draft</Button><Button icon={<DownloadSimpleIcon size={16} aria-hidden="true" />} download={`${ticket?.id ?? 'ticket'}-draft.md`} href={`data:text/markdown;charset=utf-8,${encode(draft)}`}>Download draft</Button><Button icon={<ArrowClockwiseIcon size={16} aria-hidden="true" />} disabled={busy || uploading} onClick={() => void loadCurrentVersion()}>Load current version</Button></div></div>}
    {ticket && <div className="ticket-facts"><p><TreeStructureIcon size={16} aria-hidden="true" /><span>Dependencies</span>{ticket.dependencies.length ? ticket.dependencies.join(', ') : 'None'}</p><p><SealCheckIcon size={16} aria-hidden="true" /><span>Approval</span>{ticket.approvedRevision === ticket.revision ? 'Current revision approved' : 'Current revision not approved'}</p><p><ListChecksIcon size={16} aria-hidden="true" /><span>Acceptance criteria</span>{ticket.criteria.length}</p></div>}
    {ticket && <>
      {activeTab !== 'review' && !(runPanel && (working || ticket.status === 'done' || awaitingReview)) && <section className="ticket-actions" aria-label="Ticket actions"><div className="toolbar">
        {!blockedRun && ticket.status !== 'blocked' && <Button icon={<CheckCircleIcon size={16} aria-hidden="true" />} disabled={actionsBusy || ticket.removed || !!ticket.error || dirty || stale || working || ticket.status === 'done' || ticket.approvedRevision === ticket.revision} onClick={() => void action('approve')}>Approve this revision</Button>}
        {blockedRun && <Button icon={<ArrowCounterClockwiseIcon size={16} aria-hidden="true" />} onClick={() => selectTab('recovery')}>Review recovery</Button>}
        {!blockedRun && ['failed', 'interrupted'].includes(ticket.status) && <Button icon={<ArrowCounterClockwiseIcon size={16} aria-hidden="true" />} disabled={actionsBusy || dirty || stale || ticket.removed || !!ticket.error} onClick={() => void action('retry')}>Review & retry</Button>}
        {tickets.length > 1 && <><Button icon={<ArrowUpIcon size={16} aria-hidden="true" />} disabled={actionsBusy || tickets[0]?.id === ticket.id || working} onClick={() => { const i = tickets.findIndex(value => value.id === ticket.id); void action('reorder', (tickets[i - 1]?.order ?? ticket.order) - 0.5); }}>Move up</Button><Button icon={<ArrowDownIcon size={16} aria-hidden="true" />} disabled={actionsBusy || tickets.at(-1)?.id === ticket.id || working} onClick={() => { const i = tickets.findIndex(value => value.id === ticket.id); void action('reorder', (tickets[i + 1]?.order ?? ticket.order) + 0.5); }}>Move down</Button></>}
      <Tooltip title="Approval is revision-bound, not a command to bypass dependencies or pauses. Dependencies wait for Done, not Needs review."><Button type="text" aria-label="About approval" icon={<InfoIcon size={16} aria-hidden="true" />} /></Tooltip></div>{ticket.status === 'interrupted' && <p className="warning-text">Recovery required: inspect the previous transcript and partial changes before explicitly retrying. No mutating action is replayed automatically.</p>}{working && <p className="warning-text">To stop active work, open its run and pause it. Repository pause only prevents future starts.</p>}</section>}
      {ticket.status === 'blocked' && !blockedRun && <p className="warning-text" role="alert">Blocked source run unavailable. Check Activity before taking action.</p>}
      {!runPanel && currentRun?.status === 'failed' && !currentRun.lifecycle && currentRun.error && <p className="error-banner" role="alert">{currentRun.error}</p>}
      {!blockedRun && currentRun?.lifecycle && activeTab !== 'run' && <p className={currentRun.lifecycle.phase === 'assistance' ? 'warning-text' : 'muted'}><Tag>{lifecycleLabels[currentRun.lifecycle.phase]}</Tag> {lifecycleOwnsCompletion(currentRun) ? 'The autonomous lifecycle owns completion; routine human Done is unavailable.' : currentRun.lifecycle.exception} <Button icon={<ArrowSquareOutIcon size={16} aria-hidden="true" />} type="link" onClick={() => onRun(currentRun.id)}>Review lifecycle evidence</Button></p>}
    </>}
    {ticket && <Tabs className="ticket-tabs" tabBarGutter={12} activeKey={activeTab} onChange={selectTab} aria-label="Ticket sections" items={[
      ...(reviewAvailable ? [{ key: 'review', label: <span className="tab-label"><SealCheckIcon size={16} aria-hidden="true" />Review</span>, children: <TicketReview
        repo={repo} ticket={ticket} run={reviewRun} api={api} workspaceOwned={workspaceOwned} busy={busy} schedulerPaused={settings?.paused} onRun={onRun} onRecheck={onRecheck}
        actions={awaitingReview && reviewRun && !lifecycleOwnsCompletion(reviewRun) && <div className="toolbar">
          <Button icon={<SealCheckIcon size={16} aria-hidden="true" />} type="primary" disabled={actionsBusy || dirty || stale || ticket.removed || !reviewRun.evidence.length} onClick={() => void action('done')}>Accept evidence · Done</Button>
          <Button icon={<ChatCircleDotsIcon size={16} aria-hidden="true" />} disabled={actionsBusy || dirty || stale || ticket.removed} onClick={() => void action('changes')}>Request changes</Button>
        </div>}
      /> }] : []),
      ...(runPanel ? [{ key: 'run', label: <span className="tab-label"><ClockCounterClockwiseIcon size={16} aria-hidden="true" />Run</span>, children: runPanel }] : []),
      { key: 'requirements', label: <span className="tab-label"><ListChecksIcon size={16} aria-hidden="true" />Requirements</span>, children: <>
    {ticket && <div className="requirements-heading"><h3><FileTextIcon size={16} aria-hidden="true" />Requirements</h3><Button icon={<PencilSimpleIcon size={16} aria-hidden="true" />} disabled={actionsBusy || (editing && unsaved)} onClick={() => setEditing(value => !value)}>{editing ? 'Reading view' : 'Edit Markdown'}</Button></div>}
    {!editing && <article className="ticket-reading" aria-label="Ticket requirements"><Markdown remarkPlugins={[remarkGfm]} skipHtml urlTransform={url => url.startsWith('attachments/') ? `${attachmentBase}${url.slice('attachments/'.length)}` : defaultUrlTransform(url)} components={{ a: ({ href, children }) => <a href={href} rel="noreferrer">{children}</a> }}>{draft.replace(/^(?:\uFEFF)?---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/, '')}</Markdown></article>}
{!assisted && ticketForm}
      </> },
      ...(blockedRun ? [{ key: 'recovery', label: <span className="tab-label"><ArrowCounterClockwiseIcon size={16} aria-hidden="true" />Recovery</span>, children: <BlockedRecovery key={blockedRun.id} repo={repo} ticket={ticket} run={blockedRun} api={api} execute={execute} disabled={actionsBusy || dirty || stale || ticket.removed || !!ticket.error} onDirtyChange={setRecoveryDirty} /> }] : []),
      { key: 'execution', label: <span className="tab-label"><GaugeIcon size={16} aria-hidden="true" />Execution</span>, children: <>
{ticket && settings && <TicketExecution ticket={ticket} settings={settings} api={api} execute={execute} disabled={busy || uploading || stagedCount > 0 || dirty || stale || working || ticket.removed || !!ticket.error} onDirtyChange={setExecutionDirty} />}
      </> },
      { key: 'activity', label: <span className="tab-label"><ClockCounterClockwiseIcon size={16} aria-hidden="true" />Activity{runs.length > 0 && <span className="ticket-tab-count">({runs.length})</span>}</span>, children: <>
    {publicationError && <p className="warning-text" role="alert">Publication source could not be loaded: {publicationError}</p>}
      <section className="activity-section" aria-labelledby="history-heading"><h3 id="history-heading"><ClockCounterClockwiseIcon size={16} aria-hidden="true" />Run history</h3>{runs.length ? <ul className="run-list">{runs.map(run => <li key={run.id}><Button className="run-history-entry" onClick={() => onRun(run.id)}><span><Status value={run.status} /> <time dateTime={new Date(run.started).toISOString()}>{new Date(run.started).toLocaleString()}</time></span><small>Revision {run.revision.slice(0, 10)}{run.revision !== ticket.revision ? ' · Older requirements' : ' · Current requirements'} · {run.configuration?.engineeringMode === 'standard' ? 'Standard OMP' : 'OMP + pstack'}</small>{run.dialog && <Tag className="attention">Answer needed</Tag>}</Button></li>)}</ul> : <p className="muted">No runs yet. A session starts only when this revision is eligible and permitted.</p>}</section>
      <section className="activity-section" aria-labelledby="attachment-heading"><h3 id="attachment-heading"><PaperclipIcon size={16} aria-hidden="true" />Attachments<Tooltip title="Paste files into either editor to attach them. References are not executable instructions. Describe each file's purpose in the Markdown. Use synthetic examples, never credentials."><Button type="text" size="small" aria-label="About attachments" icon={<InfoIcon size={16} aria-hidden="true" />} /></Tooltip></h3>{ticket.attachments.length ? <ul className="attachment-list">{ticket.attachments.map(file => <li key={file.name}><Button type="link" href={`${path}/attachments/${encode(file.name)}`} target="_blank" rel="noreferrer">{file.name}</Button><small>{(file.size / 1024).toFixed(1)} KB</small><Button icon={<EyeIcon size={16} aria-hidden="true" />} onClick={() => setAttachment(attachment === file.name ? '' : file.name)}>{attachment === file.name ? 'Close preview' : 'Preview'}</Button></li>)}</ul> : <p className="muted">No attachments. Paste files into the editor to add them.</p>}{attachment && ticket.attachments.some(file => file.name === attachment) && <AttachmentPreview key={`${attachment}-${ticket.revision}`} name={attachment} url={`${path}/attachments/${encode(attachment)}`} api={api} />}</section>
    {ticket && publications.map(source => <section className="activity-section" aria-labelledby={`publication-${source.publicationId}`} key={source.publicationId}><h3 id={`publication-${source.publicationId}`}><GitBranchIcon size={16} aria-hidden="true" />Published from workspace</h3><p><Link to={`/projects/${encode(repo.id)}/tickets/new/agent?workspace=${encode(source.workspaceId)}${source.sourcePlanRevisionId ? `&plan=${encode(source.sourcePlanRevisionId)}` : ''}`}><ArrowSquareOutIcon size={16} aria-hidden="true" /> Open source workspace</Link>{source.originalRevision && source.originalRevision !== ticket.revision && <span className="warning-text"> · Modified since publication</span>}</p><details className="run-technical-details"><summary>Identifiers</summary><dl className="publication-identifiers"><dt>Workspace</dt><dd>{source.workspaceId}</dd><dt>Plan revision</dt><dd>{source.sourcePlanRevisionId ?? 'No plan'}</dd><dt>Proposal set</dt><dd>{source.proposalSetId ?? 'Unavailable'}</dd><dt>Review</dt><dd>{source.reviewId} (version {source.reviewVersion})</dd><dt>Publication</dt><dd>{source.publicationId}</dd><dt>Task</dt><dd>{source.taskKey}</dd><dt>Published dependencies</dt><dd>{source.dependencies.join(', ') || 'None'}</dd><dt>Original revision</dt><dd>{source.originalRevision ?? 'Unavailable'}</dd><dt>Current revision</dt><dd>{ticket.revision}</dd></dl></details></section>)}
      </> },
    ]} />}
    {assisted && <AgentTicketDraft repoId={repo.id} taskMode={agentChat ? repo.mode : undefined} slots={chatSlots} api={api} files={draftFiles} onUpload={uploadFiles} onDirtyChange={setAgentDirty} onBusyChange={setAgentBusy} disabled={busy || uploading} onClearFiles={() => {
      for (const file of staged.current) if (file.objectUrl) URL.revokeObjectURL(file.objectUrl);
      staged.current = []; setDraftFiles([]); setStagedCount(0); setAttachmentUrls({}); setUploadError('');
    }} onBeforeWorkspaceChange={async () => {
      if (staged.current.length && !await modal.confirm({ title: 'Discard unsubmitted attachments?', content: 'Switching drops files staged in this tab. Submitted conversation attachments remain saved.', okText: 'Discard files and continue', cancelText: 'Keep this conversation', okButtonProps: { danger: true } })) return false;
      return true;
    }} />}
    {!ticket && !assisted && ticketForm}
  </div>;
}

function AttachmentPreview({ name, url }: { name: string; url: string; api: RequestApi }) {
  const [text, setText] = useState<string>();
  const [error, setError] = useState('');
  const image = /\.(png|jpe?g|gif|webp)$/i.test(name);
  const readable = /\.(json|txt|md|csv)$/i.test(name);
  useEffect(() => {
    if (!readable) return;
    const controller = new AbortController();
    void fetch(url, { signal: controller.signal, credentials: 'same-origin' }).then(async response => { if (!response.ok) throw new Error(`Attachment request failed (${response.status}). Sign in again if your session expired.`); const value = await response.text(); setText(value); }).catch(cause => { if (!controller.signal.aborted) setError(errorMessage(cause)); });
    return () => controller.abort();
  }, [url, readable]);
  return <div className="attachment-preview"><h4>{name}</h4>{image ? <img src={url} alt={`Attachment reference: ${name}`} onError={() => setError('Image could not be loaded. Your session may have expired.')} /> : readable ? <pre tabIndex={0}>{text ?? 'Loading text...'}</pre> : <p>This document is not rendered inline. <Button type="link" href={url} target="_blank" rel="noreferrer">Download and inspect {name}</Button>.</p>}{error && <p role="alert" className="warning-text">{error}</p>}</div>;
}
