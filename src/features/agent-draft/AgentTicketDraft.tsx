import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, Checkbox, Drawer, Grid, Input, Modal, Popover, Tag, Tooltip } from 'antd';
import { ArrowDownIcon, ArrowUpIcon, CaretDownIcon, StackIcon, TicketIcon, CopyIcon, GearIcon, PlusIcon, SidebarSimpleIcon, ArrowClockwiseIcon, TrashIcon, StopIcon, XIcon, RocketLaunchIcon, ListIcon, SparkleIcon } from '@phosphor-icons/react';
import { useSearchParams } from 'react-router';
import type { AgentWorkspace, AgentWorkspaceSnapshot, AgentWorkspaceSummary, ResponseGenerationModels, ResponseOperation } from '../../../shared/agent-workspace-contracts';
import type { DraftContext, DraftPreparation, DraftSnapshot } from '../../../shared/drafting-contracts';
import type { Mode } from '../../../shared/contracts';
import type { UploadAttachments } from '../../lib/attachments';
import MessageMarkdown from './MessageMarkdown';
import ChatHistory from './ChatHistory';
import ChatSettingsModal from './ChatSettingsModal';
import InterruptedPublications from './InterruptedPublications';
import RenameChatModal from './RenameChatModal';
import PendingTurnPanel from './PendingTurnPanel';
import TicketCreationModal, { type PublicationInspection } from './TicketCreationModal';
import { asReadable, displayText, legacyExtractionPrefix } from './messageText';
import MarkdownEditor from '../../components/MarkdownEditor';
import { jsonRequest, type RequestApi } from '../../lib/http';
import { acceptedComposerText, mergeWorkspaceRuntime } from './agentWorkspaceState';
import { pendingAgentTurn, pendingTurnBody, type PendingAgentTurn } from './pendingAgentTurn';
import { usePendingTurn } from './usePendingTurn';
import ModelPicker from '../../components/ModelPicker';
import './AgentTicketDraft.css';
import { errorMessage } from '../../../shared/errors';

/** Optional chat-first layout hooks used by the Agent workspace. Classic leaves these unset. */
export interface ChatSlots {
  /** Rendered above the saved chat list, e.g. a project switcher. */
  sidebarTop?: ReactNode;
  /** Rendered at the end of the chat header, e.g. the Work pane toggle. */
  headerActions?: ReactNode;
  /** Right-hand pane beside the conversation. */
  aside?: ReactNode;
  /** Live cards for tickets saved from a response. */
  renderTickets?: (operation: ResponseOperation) => ReactNode;
  /** Starter prompts shown in an empty chat. */
  suggestions?: string[];
  /** Empty-chat heading. */
  greeting?: string;
}

interface Props {
  repoId: string;
  slots?: ChatSlots;
  taskMode?: Mode;
  api: RequestApi;
  files: { name: string; file: File }[];
  onUpload: UploadAttachments;
  onClearFiles: () => void;
  onBeforeWorkspaceChange: () => Promise<boolean>;
  onDirtyChange: (dirty: boolean) => void;
  onBusyChange: (busy: boolean) => void;
  disabled?: boolean;
}

const json = (body: unknown, method = 'POST') => jsonRequest(method, body);
const emptyMessages: DraftSnapshot['messages'] = [];

export default function AgentTicketDraft({ repoId, taskMode, slots, api, files, onUpload, onClearFiles, onBeforeWorkspaceChange, onDirtyChange, onBusyChange, disabled = false }: Props) {
  const [search, setSearch] = useSearchParams();
  const canDelegate = taskMode === 'automatic';
  const taskAction = canDelegate ? 'Delegate task' : 'Prepare task';
  const ticketListPath = `/${taskMode ? 'agent' : 'projects'}/${encodeURIComponent(repoId)}`;
  const [workspaces, setWorkspaces] = useState<AgentWorkspaceSummary[]>([]);
  const [workspace, setWorkspace] = useState<AgentWorkspace>();
  const [snapshot, setSnapshot] = useState<DraftSnapshot | null>(null);
  const [prompt, setPrompt] = useState('');
  const [copiedIndex, setCopiedIndex] = useState<number>();
  const [replies, setReplies] = useState<Record<number, string>>({});
  const [title, setTitle] = useState('');
  const [renaming, setRenaming] = useState<AgentWorkspaceSummary | null>(null);
  const savedTitle = useRef('');
  const [showArchived, setShowArchived] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try { return localStorage.getItem('omp-chat-sidebar') === 'collapsed'; } catch { return false; }
  });
  const [composerPanel, setComposerPanel] = useState<'model' | 'context' | 'closed'>();
  const screens = Grid.useBreakpoint();
  const [excluded, setExcluded] = useState<string[]>([]);
  const intent = 'discussion';
  const [researchPaths, setResearchPaths] = useState('');
  const pendingTurn = usePendingTurn();
  const { pending, ready: pendingReady, settle: settlePending, markUnknown: markPendingUnknown } = pendingTurn;
  const [prepared, setPrepared] = useState<{ input: string; value: DraftPreparation }>();
  const [operation, setOperation] = useState('Loading chats…');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [error, setError] = useState('');
  const [modal, modalContext] = Modal.useModal();
  const [batchOperations, setBatchOperations] = useState<NonNullable<AgentWorkspaceSnapshot['batchOperations']>>([]);
  const [responseOperations, setResponseOperations] = useState<NonNullable<AgentWorkspaceSnapshot['responseOperations']>>([]);
  const [ticketResponse, setTicketResponse] = useState<number>();
  const [generationModels, setGenerationModels] = useState<ResponseGenerationModels>();
  const [generationModel, setGenerationModel] = useState('');
  const [generationThinking, setGenerationThinking] = useState('');
  const [eligibleResponseIndices, setEligibleResponseIndices] = useState<number[]>([]);
  const [inspections, setInspections] = useState<Record<string, PublicationInspection>>({});
  const [following, setFollowing] = useState(true);
  const conversation = useRef<HTMLDivElement>(null);
  const alive = useRef(true);
  const locked = useRef(false);
  const session = useRef('');
  const root = `/api/repos/${encodeURIComponent(repoId)}/agent-workspaces`;
  const selectionKey = `omp-agent-workspace:${repoId}`;
  const path = workspace ? `${root}/${encodeURIComponent(workspace.id)}` : '';
  const busy = !!operation || snapshot?.status === 'busy';
  const unavailable = disabled || busy || !workspace || workspace.archived;
  const connected = !!snapshot && snapshot.status !== 'stopped';
  const dirty = !!workspace && (title !== workspace.title || prompt !== workspace.prompt);
  const replyDirty = Object.values(replies).some(text => text.length > 0);
  const clarification = responseOperations.find(item => item.responseIndex === ticketResponse && item.state === 'clarification');
  const clarifying = !!clarification;
  const composerText = clarification ? replies[clarification.responseIndex] ?? '' : prompt;
  const input = JSON.stringify([composerText, intent, excluded, files.map(file => [file.name, file.file.size, file.file.lastModified]), snapshot?.model, snapshot?.thinking, workspace?.version]);
  const preparation = prepared?.input === input ? prepared.value : undefined;
  // A failed reply shows its own reason; do not repeat it in the page banner.
  const runtimeError = snapshot?.error && !snapshot.messages.some(message => message.error === snapshot.error) ? snapshot.error : '';
  const contextOpen = composerPanel === 'context' || (!composerPanel && !!(error || runtimeError || preparation?.ready === false));
  const contexts = preparation?.contexts ?? Array.from(new Map<string, Pick<DraftContext, 'key' | 'label' | 'detail'>>([
    ...files.map(file => [`upload:${file.name}`, { key: `upload:${file.name}`, label: file.name, detail: 'Check context to validate these bytes for the effective model.' }] as const),
    ...(prepared?.value.contexts ?? []).map(context => [context.key, context] as const),
  ]).values()).map(context => ({ ...context, status: excluded.includes(context.key) ? 'excluded' : 'pending' }));
  const messages = snapshot?.messages ?? workspace?.messages ?? emptyMessages;
  const chatFirst = !!slots;
  // Chat-first offers one inline action under the newest eligible reply; older replies keep the compact icon.
  const offerIndex = chatFirst && taskMode && eligibleResponseIndices.includes(messages.length - 1) && !responseOperations.some(item => item.responseIndex === messages.length - 1) ? messages.length - 1 : -1;

  useEffect(() => { onDirtyChange(dirty || replyDirty); }, [dirty, replyDirty, onDirtyChange]);
  useEffect(() => { onBusyChange(busy); }, [busy, onBusyChange]);
  useEffect(() => {
    const previous = savedTitle.current;
    const next = workspace?.title ?? '';
    savedTitle.current = next;
    setTitle(current => current === previous ? next : current);
  }, [workspace?.title]);

  function remember(value: AgentWorkspace) {
    setWorkspaces(current => [value, ...current.filter(item => item.id !== value.id)].sort((a, b) => b.updatedAt - a.updatedAt));
  }

  function adoptAcceptedDraft(turn: PendingAgentTurn, accepted: boolean, saved?: AgentWorkspace) {
    const submitted = turn.entries.find(entry => entry.name === 'prompt')?.value;
    const kind = turn.entries.find(entry => entry.name === 'intent')?.value;
    if (!accepted || kind === 'task_extraction' || typeof submitted !== 'string' || !submitted.trim()) return;
    if (turn.replyResponseIndex !== undefined) {
      const index = turn.replyResponseIndex;
      setReplies(current => ({ ...current, [index]: acceptedComposerText(current[index] ?? '', turn.composerText ?? submitted, true) }));
      setTicketResponse(undefined); setFollowing(true);
    } else {
      setPrompt(current => acceptedComposerText(current, turn.composerText ?? submitted, true));
    }
    if (saved) setWorkspace(current => current?.id === saved.id
      ? mergeWorkspaceRuntime(saved.prompt === '' && acceptedComposerText(current.prompt, submitted, true) === '' ? { ...current, prompt: '' } : current, saved)
      : current);
  }

  function load(value: AgentWorkspaceSnapshot, discardFiles = true) {
    setTicketResponse(undefined);
    setReplies({});
    setGenerationModels(undefined); setGenerationModel(''); setGenerationThinking('');
    localStorage.setItem(selectionKey, value.workspace.id);
    void pendingTurn.open(value.workspace.id, turn => {
      if (turn?.replyResponseIndex !== undefined && turn.composerText !== undefined) {
        setReplies({ [turn.replyResponseIndex]: turn.composerText });
      }
    }).catch(cause => { if (alive.current) setError(errorMessage(cause)); });
    setBatchOperations(value.batchOperations ?? []);
    setResponseOperations(value.responseOperations ?? []);
    setEligibleResponseIndices(value.eligibleResponseIndices ?? []);
    setWorkspace(value.workspace); remember(value.workspace);
    setSnapshot(value.draft); session.current = value.draft && value.draft.status !== 'stopped' ? value.workspace.id : '';
    setPrompt(value.workspace.prompt); setTitle(value.workspace.title);
    setExcluded([]); setPrepared(undefined);
    if (discardFiles) onClearFiles();
  }

  useEffect(() => {
    alive.current = true;
    locked.current = true;
    let cancelled = false;
    const query = new URLSearchParams(window.location.search);
    const linkedWorkspace = query.get('workspace');
    const taskRequestId = query.get('request');
    const linkedTask = !linkedWorkspace && taskRequestId
      ? api<AgentWorkspaceSnapshot>(root, json({ taskRequestId }))
      : Promise.resolve(undefined);
    void linkedTask.then(async task => {
      if (cancelled) return;
      if (task) load(task);
      const values = await api<AgentWorkspaceSummary[]>(root);
      if (cancelled) return;
      setWorkspaces(values);
      if (task) return;
      const selected = linkedWorkspace ?? localStorage.getItem(selectionKey);
      const first = values.find(value => value.id === selected) ?? (!linkedWorkspace ? values.find(value => !value.archived) : undefined);
      if (linkedWorkspace && !first) setError('The linked chat is unavailable.');
      if (first) {
        const value = await api<AgentWorkspaceSnapshot>(`${root}/${encodeURIComponent(first.id)}`);
        if (!cancelled) {
          load(value);
          if (query.get('plan') && !value.workspace.planRevisions.some(revision => revision.id === query.get('plan'))) setError('The linked historical plan is unavailable.');
        }
      } else if (!linkedWorkspace) {
        const value = await api<AgentWorkspaceSnapshot>(root, json({}));
        if (!cancelled) load(value);
      }
    }).catch(cause => { if (!cancelled) setError(errorMessage(cause)); }).finally(() => { if (!cancelled) { locked.current = false; setOperation(''); } });
    return () => {
      cancelled = true; alive.current = false;
      locked.current = false;
      if (session.current) void api(`${root}/${encodeURIComponent(session.current)}/session`, { method: 'DELETE', keepalive: true }).catch(() => undefined);
    };
    // Editor callbacks are deliberately not loading triggers: typing never reloads saved editors.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, root, selectionKey, loadAttempt]);

  useEffect(() => {
    if (following && conversation.current) conversation.current.scrollTop = conversation.current.scrollHeight;
  }, [messages, following]);

  useEffect(() => {
    if (!path || !responseOperations.some(item => item.state === 'generating' || item.state === 'publishing')) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void api<AgentWorkspaceSnapshot>(path).then(value => {
        if (!cancelled) setResponseOperations(value.responseOperations ?? []);
      }).catch(cause => { if (!cancelled) setError(`Could not check ticket creation: ${errorMessage(cause)}. Use Check ticket creation to refresh the saved status; generation has not been retried.`); });
    }, 1000);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [api, path, responseOperations]);
  useEffect(() => {
    if (!path || (snapshot?.status !== 'busy' && !pending)) return;
    let cancelled = false;
    let timer: number;
    const poll = async () => {
      try {
        const receipt = pending ? await api<{ accepted: boolean; resolved?: boolean }>(`${path}/turns/${encodeURIComponent(pending.key)}`) : undefined;
        if (!cancelled && pending) adoptAcceptedDraft(pending, receipt?.accepted === true);
        const value = await api<AgentWorkspaceSnapshot>(path);
        if (cancelled) return;
        applyRuntime(value);
        if (pending) {
          adoptAcceptedDraft(pending, receipt?.accepted === true, value.workspace);
          if (receipt?.accepted || receipt?.resolved) {
            await settlePending(pending);
            if (cancelled) return;
          } else {
            markPendingUnknown();
            if (value.draft?.status !== 'busy') return;
          }
        }
        if (value.draft?.status !== 'busy') { remember(value.workspace); return; }
      } catch (cause) {
        if (cancelled) return;
        setError(`Status check failed: ${errorMessage(cause)}. Available editors remain untouched; checking again without replaying the turn.`);
      }
      timer = window.setTimeout(() => void poll(), 700);
    };
    timer = window.setTimeout(() => void poll(), 350);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [api, path, snapshot?.status, pending, settlePending, markPendingUnknown]);

  function applyRuntime(value: AgentWorkspaceSnapshot) {
    setSnapshot(value.draft);
    setEligibleResponseIndices(value.eligibleResponseIndices ?? []);
    setResponseOperations(value.responseOperations ?? []);
    setWorkspace(current => current ? mergeWorkspaceRuntime(current, value.workspace) : current);
  }

  async function run(name: string, work: () => Promise<void>) {
    if (locked.current || disabled) return;
    locked.current = true; setOperation(name); setError('');
    setComposerPanel(current => current === 'closed' ? undefined : current);
    try { await work(); }
    catch (cause) { if (alive.current) setError(errorMessage(cause)); }
    finally { locked.current = false; if (alive.current) setOperation(''); }
  }

  async function saveEditors() {
    if (!workspace) throw new Error('Open a chat first.');
    const value = await api<AgentWorkspaceSnapshot>(path, json({ version: workspace.version, ...(title !== workspace.title ? { title } : {}), prompt }, 'PATCH'));
    if (!alive.current) return value;
    setWorkspace(value.workspace); remember(value.workspace); setSnapshot(value.draft);
    setEligibleResponseIndices(value.eligibleResponseIndices ?? []);
    setResponseOperations(value.responseOperations ?? []);
    return value;
  }


  async function protectSwitch() {
    if (replyDirty && !await modal.confirm({ title: 'Discard unsent ticket replies?', content: 'Ticket replies are separate from the saved chat draft. Switching conversations discards these unsent replies.', okText: 'Discard replies and continue', cancelText: 'Keep editing', okButtonProps: { danger: true } })) return false;
    if (dirty) {
      if (!await modal.confirm({ title: 'Save conversation before switching?', content: 'Save your title and unsent message before opening another conversation. A conflicting save preserves your edits.', okText: 'Save and continue', cancelText: 'Keep editing' })) return false;
      await saveEditors();
    }
    return onBeforeWorkspaceChange();
  }

  async function stopSession() {
    if (!session.current) return;
    const id = session.current;
    const stopped = await api<DraftSnapshot>(`${root}/${encodeURIComponent(id)}/session`, { method: 'DELETE' });
    session.current = '';
    setWorkspace(current => current ? { ...current, messages: stopped.messages, model: stopped.model, thinking: stopped.thinking } : current);
    setSnapshot(null);
  }

  function openWorkspace(id?: string) {
    // The open chat is already blank: reuse it instead of piling up empty chats.
    if (!id && workspace && !workspace.archived && !messages.length && !prompt.trim()) {
      setHistoryOpen(false);
      document.querySelector<HTMLElement>('.agent-composer .cm-content')?.focus();
      return;
    }
    void run(id ? 'Opening chat…' : 'Creating chat…', async () => {
      if (!await protectSwitch()) return;
      await stopSession();
      const value = id ? await api<AgentWorkspaceSnapshot>(`${root}/${encodeURIComponent(id)}`) : await api<AgentWorkspaceSnapshot>(root, json({}));
      if (alive.current) {
        load(value);
        setHistoryOpen(false);
        if (search.has('request')) setSearch({ workspace: value.workspace.id }, { replace: true });
      }
    });
  }

  function contextBody(submittedPrompt = composerText) {
    const data = new FormData();
    data.set('prompt', submittedPrompt); data.set('excluded', JSON.stringify(excluded));
    data.set('intent', intent);
    if (workspace) data.set('contextVersion', String(workspace.version));
    for (const file of files) data.append('files', file.file, file.name);
    return data;
  }

  async function prepare(key = input, version = workspace?.version) {
    const body = contextBody();
    if (version !== undefined) body.set('contextVersion', String(version));
    const value = await api<DraftPreparation>(`${path}/session/context`, { method: 'POST', body });
    if (alive.current) setPrepared({ input: key, value });
    return value;
  }

  async function connect() {
    const value = await api<AgentWorkspaceSnapshot>(`${path}/connect`, json({}));
    if (!alive.current) { await api(`${path}/session`, { method: 'DELETE' }); throw new Error('Chat closed while connecting.'); }
    session.current = value.workspace.id;
    applyRuntime(value);
    remember(value.workspace); setPrepared(undefined);
    return value;
  }

  function selectModel(body: { provider: string; modelId: string } | { thinking: string }) {
    void run('Updating saved drafting model…', async () => {
      const next = await api<DraftSnapshot>(`${path}/session/model`, json(body));
      setSnapshot(next); setPrepared(undefined);
      setWorkspace(current => current ? { ...current, model: next.model, thinking: next.thinking } : current);
      const current = await api<AgentWorkspaceSnapshot>(path);
      setWorkspace(previous => previous ? mergeWorkspaceRuntime(previous, current.workspace) : previous);
      const key = JSON.stringify([composerText, intent, excluded, files.map(file => [file.name, file.file.size, file.file.lastModified]), next.model, next.thinking, current.workspace.version]);
      await prepare(key, current.workspace.version);
    });
  }

  async function reconcilePending(turn: PendingAgentTurn) {
    const receipt = await api<{ accepted: boolean; resolved?: boolean }>(`${path}/turns/${encodeURIComponent(turn.key)}`);
    if (alive.current) adoptAcceptedDraft(turn, receipt.accepted);
    const value = await api<AgentWorkspaceSnapshot>(path);
    if (!alive.current) return true;
    applyRuntime(value);
    remember(value.workspace);
    adoptAcceptedDraft(turn, receipt.accepted, value.workspace);
    if (receipt.accepted || receipt.resolved) {
      await pendingTurn.settle(turn);
      return true;
    }
    pendingTurn.markUnknown();
    return false;
  }

  async function submitTurn(turn: PendingAgentTurn) {
    try {
      const next = await api<DraftSnapshot>(`${path}/session/turn`, { method: 'POST', headers: { 'Idempotency-Key': turn.key }, body: pendingTurnBody(turn) });
      if (alive.current) {
        setSnapshot(next);
        adoptAcceptedDraft(turn, next.acceptedTurnKey === turn.key);
      }
      await reconcilePending(turn);
    } catch (cause) {
      // A failed HTTP request says nothing about provider acceptance.
      if (alive.current) setError(`Send outcome uncertain: ${errorMessage(cause)}. Check the saved request before retrying.`);
      await reconcilePending(turn).catch(() => undefined);
    }
  }

  function send(clarification?: ResponseOperation, retryText?: string) {
    const text = retryText ?? (clarification ? replies[clarification.responseIndex] ?? '' : prompt);
    if (unavailable || pending || !pendingReady || !text.trim()) return;
    const submittedPrompt = clarification
      ? `Clarification for ticket creation from assistant response ${clarification.responseIndex + 1}:\n\nSource response:\n${messages[clarification.responseIndex].text}\n\nQuestions:\n${(clarification.questions ?? []).map(question => `- ${question}`).join('\n')}\n\nMy answers:\n${text}\n\nApply my answers (if I defer to your recommendation, adopt your recommended option for each question). Reply with the updated summary plan with every question resolved, ready for ticket creation. Do not repeat the questions.`
      : text;
    void run('Preparing message…', async () => {
      if (!connected) await connect();
      const saved = await saveEditors();
      const body = contextBody(submittedPrompt);
      body.set('contextVersion', String(saved.workspace.version));
      const checked = await api<DraftPreparation>(`${path}/session/context`, { method: 'POST', body });
      const key = JSON.stringify([text, intent, excluded, files.map(file => [file.name, file.file.size, file.file.lastModified]), saved.draft?.model, saved.draft?.thinking, saved.workspace.version]);
      if (alive.current) setPrepared({ input: key, value: checked });
      if (!checked.ready) throw new Error('Selected context is not ready. Replace unreadable references or explicitly mark them reference-only, then check again.');
      const turn = pendingAgentTurn(workspace!.id, body);
      turn.composerText = text;
      if (clarification) turn.replyResponseIndex = clarification.responseIndex;
      await pendingTurn.track(turn);
      setOperation('Starting discussion turn…');
      await submitTurn(turn);
    });
  }

  async function copyResponse(index: number) {
    try {
      await navigator.clipboard.writeText(messages[index].text);
      setCopiedIndex(index);
      window.setTimeout(() => setCopiedIndex(current => current === index ? undefined : current), 1500);
    } catch (cause) {
      setError(`Could not copy response: ${errorMessage(cause)}`);
    }
  }

  function research() {
    void run('Retrieving repository evidence…', async () => {
      const saved = dirty ? await saveEditors() : { workspace: workspace! };
      const value = await api<AgentWorkspaceSnapshot>(`${path}/research`, json({ version: saved.workspace.version, paths: researchPaths.split('\n').map(item => item.trim()).filter(Boolean) }));
      setWorkspace(value.workspace); remember(value.workspace); setSnapshot(value.draft); setPrepared(undefined);
    });
  }

  function archive(target: AgentWorkspaceSummary | undefined = workspace) {
    void run(target?.archived ? 'Restoring chat…' : 'Archiving chat…', async () => {
      if (!target) return;
      const current = target.id === workspace?.id;
      const version = current && dirty ? (await saveEditors()).workspace.version : target.version;
      if (!await modal.confirm({ title: target.archived ? 'Restore this chat?' : 'Archive this chat?', content: 'Messages and tickets are kept. Archiving stops the connected process; nothing is deleted.', okText: target.archived ? 'Restore chat' : 'Stop and archive', cancelText: 'Cancel' })) return;
      if (current) await stopSession();
      const value = await api<AgentWorkspaceSnapshot>(`${root}/${encodeURIComponent(target.id)}`, json({ version, archived: !target.archived }, 'PATCH'));
      remember(value.workspace);
      if (current) { setWorkspace(value.workspace); setSnapshot(value.draft); }
    });
  }

  function rename(target: AgentWorkspaceSummary, next: string) {
    setRenaming(null);
    if (next === target.title) return;
    void run('Renaming chat…', async () => {
      const current = target.id === workspace?.id;
      const version = current && dirty ? (await saveEditors()).workspace.version : target.version;
      const value = await api<AgentWorkspaceSnapshot>(`${root}/${encodeURIComponent(target.id)}`, json({ version, title: next }, 'PATCH'));
      remember(value.workspace);
      if (current) { setWorkspace(value.workspace); setTitle(value.workspace.title); }
    });
  }

  function remove(target: AgentWorkspaceSummary | undefined = workspace) {
    void run('Deleting chat…', async () => {
      if (!target) return;
      if (!await modal.confirm({
        title: <><TrashIcon size={16} aria-hidden="true" />Delete this chat?</>,
        content: <p>"{target.title}" and its saved messages will be permanently deleted. Tickets already created from it are kept. This cannot be undone.</p>,
        okText: 'Delete chat', cancelText: 'Cancel', okButtonProps: { danger: true }, focusable: { autoFocusButton: 'cancel' },
      })) return;
      const current = target.id === workspace?.id;
      if (current) await stopSession();
      await api(`${root}/${encodeURIComponent(target.id)}`, json({ version: target.version }, 'DELETE'));
      const rest = workspaces.filter(item => item.id !== target.id);
      setWorkspaces(rest);
      if (!current) return;
      const next = rest.find(item => !item.archived);
      const value = next ? await api<AgentWorkspaceSnapshot>(`${root}/${encodeURIComponent(next.id)}`) : await api<AgentWorkspaceSnapshot>(root, json({}));
      if (alive.current) {
        load(value);
        setSettingsOpen(false);
        if (search.has('request')) setSearch({ workspace: value.workspace.id }, { replace: true });
      }
    });
  }

  function openTicketResponse(index: number) {
    setTicketResponse(index);
    setGenerationModels(undefined); setGenerationModel(''); setGenerationThinking('');
  }

  function discoverGenerationModels(index: number, model = '') {
    setGenerationModel(model); setGenerationThinking('');
    setGenerationModels(current => current ? { ...current, model: '', thinkingLevels: [] } : undefined);
    void run('Loading generation models…', async () => {
      setGenerationModels(await api<ResponseGenerationModels>(`${path}/responses/${index}/models`, json({ model })));
    });
  }

  async function confirmCreateTickets(index: number) {
    const delegate = canDelegate;
    if (!await modal.confirm({
      title: <><TicketIcon size={16} aria-hidden="true" />{taskMode ? `${taskAction} from this response?` : 'Create tickets from this response?'}</>,
      content: <p>{delegate
        ? 'Backlog generates tickets from this saved response. Eligible tickets can start without per-ticket approval while Automatic permission remains in effect. Scheduler, workspace and dependency checks still apply. Work runs with your permissions, outside a sandbox.'
        : 'The model drafts and saves tickets. Each stays held until you approve it.'}</p>,
      okText: taskMode ? taskAction : 'Create', cancelText: 'Cancel',
      okButtonProps: { icon: <TicketIcon size={16} aria-hidden="true" /> },
      cancelButtonProps: { icon: <XIcon size={16} aria-hidden="true" /> },
    })) return;
    createTickets(index, false, undefined, delegate);
  }

  function createTickets(index: number, retry = false, selection?: ResponseOperation['generation'], delegate = false) {
    // Chat-first shows progress and saved tickets inline; the window opens only when something needs attention.
    if (!chatFirst || retry) openTicketResponse(index);
    void run(retry ? 'Retrying ticket generation…' : 'Creating tickets…', async () => {
      try {
        const options = selection ? { model: `${selection.model.provider}/${selection.model.id}`, thinking: selection.thinking } : {};
        const value = await api<AgentWorkspaceSnapshot>(`${path}/responses/${index}/tickets${retry ? '/retry' : ''}`, json(delegate ? { ...options, delegate: true } : options));
        setResponseOperations(value.responseOperations ?? []);
      } catch (cause) {
        const saved = await api<AgentWorkspaceSnapshot>(path);
        setResponseOperations(saved.responseOperations ?? []);
        if (!saved.responseOperations?.some(item => item.responseIndex === index && (item.state === 'generating' || item.state === 'publishing' || item.state === 'complete'))) throw cause;
      }
    });
  }

  const composer = workspace && <div className="agent-composer" onFocus={() => { if (!connected && !unavailable && !pending) void run('Loading chat capabilities…', async () => { await connect(); }); }}>
          <MarkdownEditor label={clarifying ? 'Reply' : 'Message'} value={composerText} onChange={text => clarification ? setReplies(current => ({ ...current, [clarification.responseIndex]: text })) : setPrompt(text)} repoId={repoId} api={api} commands={snapshot?.commands ?? []} disabled={disabled || workspace.archived} onUpload={onUpload} onSubmit={() => send(clarification)}>
          {!!files.length && <p className="agent-composer-hint">Attached · {files.map(file => file.file.name).join(', ')} · Staged until sent</p>}
          <div className="agent-composer-controls" onKeyDown={event => { if (event.key === 'Escape' && (composerPanel === 'model' || contextOpen)) { const panel = contextOpen ? 'context' : 'model'; setComposerPanel('closed'); event.currentTarget.querySelector<HTMLButtonElement>(`[data-composer-panel="${panel}"]`)?.focus(); } }}>
            {!clarifying && <>
            <Popover trigger="click" placement="top" title="Model settings" open={composerPanel === 'model'} onOpenChange={open => { setComposerPanel(open ? 'model' : undefined); if (open && !connected && !unavailable) void run('Loading model settings…', async () => { await connect(); }); }} content={<div className="agent-composer-popover">
              {snapshot ? <ModelPicker modelAriaLabel="Drafting model" thinkingAriaLabel="Drafting thinking level"
                disabled={unavailable || !connected} modelDisabled={!snapshot.models.length} thinkingDisabled={!snapshot.thinkingLevels.length}
                modelPlaceholder="Choose a drafting model" model={snapshot.model ? `${snapshot.model.provider}/${snapshot.model.id}` : undefined} thinking={snapshot.thinking || undefined}
                modelOptions={snapshot.models.map(model => ({ value: `${model.provider}/${model.id}`, label: `${model.name} · ${model.provider}${model.images ? ' · images' : ''}` }))}
                thinkingOptions={snapshot.thinkingLevels.map(level => ({ value: level, label: level }))}
                onModelChange={value => { const model = snapshot.models.find(model => `${model.provider}/${model.id}` === value); if (model) selectModel({ provider: model.provider, modelId: model.id }); }}
                onThinkingChange={thinking => selectModel({ thinking })} /> : workspace.model && <p className="muted">Saved: {workspace.model.provider} / {workspace.model.id} · {workspace.thinking}</p>}
              {clarifying && <p className="muted">Model changes apply to chat and this reply, not the original generation.</p>}
              {connected && <Button disabled={disabled || !!operation} onClick={() => void run("Disconnecting…", async () => { await stopSession(); const value = await api<AgentWorkspaceSnapshot>(path); setSnapshot(value.draft); setWorkspace(current => current ? { ...current, messages: value.workspace.messages } : current); setPrepared(undefined); })}>Disconnect</Button>}
            </div>}>
              <Button type="text" className="agent-composer-model" data-composer-panel="model" aria-label="Model settings" aria-expanded={composerPanel === 'model'} title={snapshot?.model ? `${snapshot.model.id} · ${snapshot.thinking || 'default'}` : 'Model settings'}><span>{snapshot?.model?.id ?? workspace.model?.id ?? 'Model'}</span><CaretDownIcon size={12} aria-hidden="true" /></Button>
            </Popover>
          <Popover trigger="click" placement="top" title="Context & research" open={contextOpen} onOpenChange={open => setComposerPanel(open ? 'context' : 'closed')} content={<div className="agent-composer-popover">
          <details className="agent-research-tools"><summary>Repository research</summary>
            <p>Attach exact repository files to the chat. Read-only.</p>
            <label>Paths<Input.TextArea aria-label="Research paths" value={researchPaths} onChange={event => setResearchPaths(event.target.value)} autoSize={{ minRows: 2, maxRows: 6 }} disabled={unavailable || !!pending} /></label>
            <Button icon={<ArrowDownIcon size={16} aria-hidden="true" />} disabled={unavailable || !!pending || !researchPaths.trim()} onClick={research}>Retrieve files</Button>
            {!!workspace.researchReferences.length && <ul className="agent-research-references">{workspace.researchReferences.map(reference => <li key={reference.id}><details><summary>{reference.title} · {reference.status}</summary><p>{reference.summary}</p><code>{reference.location}</code></details></li>)}</ul>}
          </details>
        <section className="agent-context" aria-label="Prepared model context">
          <h3>Sent with your message · {preparation ? preparation.ready ? 'Ready' : 'Needs attention' : 'Checked on send'}</h3>
          <div className="agent-context-body">
            <div className="agent-context-heading"><p className="muted">Files and skills you mention are sent to the model. Mark one Reference only to keep it with the ticket without sending it.</p><Button icon={<ArrowClockwiseIcon size={16} aria-hidden="true" />} disabled={unavailable || !connected} onClick={() => void run('Preparing selected context…', async () => { await prepare(); })}>Check context</Button></div>
            {contexts.length ? <ul>{contexts.map(context => <li key={context.key}>
              <div><strong>{context.label}</strong><Tag>{context.status}</Tag><p>{context.detail}</p></div>
              {/^(?:file|skill|upload):/.test(context.key) && <Checkbox disabled={unavailable} checked={excluded.includes(context.key)} onChange={event => setExcluded(current => event.target.checked ? [...current, context.key] : current.filter(key => key !== context.key))}>Reference only</Checkbox>}
            </li>)}</ul> : <p className="muted">Mention a file or /skill: in your message to add it here.</p>}
          </div>
        </section>
          </div>}>
            <Tooltip title={preparation?.ready === false ? 'Context needs attention' : 'Context & research'}><Button type="text" data-composer-panel="context" aria-label={preparation?.ready === false ? 'Context needs attention' : 'Context & research'} aria-expanded={contextOpen} danger={preparation?.ready === false} icon={<StackIcon size={16} aria-hidden="true" />} /></Tooltip>
          </Popover>
            </>}
            {snapshot?.status === 'busy' && !clarifying
              ? <Tooltip title="Stop response"><Button aria-label="Stop response" icon={<StopIcon size={18} weight="fill" aria-hidden="true" />} disabled={disabled || !!operation} onClick={() => void run('Cancelling discussion turn…', async () => { setSnapshot(await api<DraftSnapshot>(`${path}/session/cancel`, json({}))); })} /></Tooltip>
              : <Tooltip title={clarifying ? 'Send reply' : 'Send'}><Button type="primary" aria-label={clarifying ? 'Send reply' : 'Send'} icon={<ArrowUpIcon size={18} aria-hidden="true" />} disabled={unavailable || !!pending || !pendingReady || !composerText.trim() || preparation?.ready === false} onClick={() => send(clarification)} /></Tooltip>}
          </div>
        {busy && <p className="agent-turn-status" role="status">{operation || 'Discussion turn in progress. Partial output remains available.'}</p>}
          </MarkdownEditor>
        </div>;
  async function checkTicketStatus() {
    const value = await api<AgentWorkspaceSnapshot>(path);
    setResponseOperations(value.responseOperations ?? []);
  }

  function checkTicketCreation() {
    void run('Checking ticket creation…', checkTicketStatus);
  }

  function inspectPublication(id: string, name: string) {
    void run(name, async () => {
      const value = await api<PublicationInspection>(`${path}/batch-operations/${encodeURIComponent(id)}/inspect`);
      setInspections(current => ({ ...current, [id]: value }));
    });
  }

  function toggleSidebar() {
    const next = !sidebarCollapsed;
    setSidebarCollapsed(next);
    try { localStorage.setItem('omp-chat-sidebar', next ? 'collapsed' : 'expanded'); } catch { /* preference is optional */ }
  }

  const history = <ChatHistory workspaces={workspaces} currentId={workspace?.id} showArchived={showArchived} loading={!!operation} disabled={busy || disabled}
    onOpen={openWorkspace} onRename={setRenaming} onArchive={archive} onRemove={remove}
    onSettings={() => { setHistoryOpen(false); setSettingsOpen(true); }} />;

  return <section className={`agent-workspace${sidebarCollapsed && screens.md !== false ? ' agent-workspace-collapsed' : ''}${chatFirst ? ' agent-chat-first' : ''}${slots?.aside ? ' agent-with-aside' : ''}`} aria-label="Persistent agent workspace">
    {modalContext}
    {screens.md === false
      ? <Drawer title="Conversations" placement="left" open={historyOpen} onClose={() => setHistoryOpen(false)} size={280}>{slots?.sidebarTop}{history}</Drawer>
      : sidebarCollapsed
        ? <aside className="agent-history-sidebar agent-history-collapsed" aria-label="Conversations">
            <Tooltip title="Show conversations" placement="right"><Button type="text" aria-label="Show conversations" aria-expanded={false} icon={<SidebarSimpleIcon size={18} aria-hidden="true" />} onClick={toggleSidebar} /></Tooltip>
            <Tooltip title="New chat" placement="right"><Button type="text" aria-label="New chat" icon={<PlusIcon size={18} aria-hidden="true" />} disabled={busy || disabled} onClick={() => openWorkspace()} /></Tooltip>
            <Tooltip title="Chat settings" placement="right"><Button className="agent-history-rail-end" type="text" aria-label="Chat settings" icon={<GearIcon size={18} aria-hidden="true" />} onClick={() => setSettingsOpen(true)} /></Tooltip>
          </aside>
        : <aside className="agent-history-sidebar" aria-label="Conversations">
            <div className="agent-history-header"><h2>Conversations</h2><Tooltip title="Hide conversations"><Button type="text" aria-label="Hide conversations" aria-expanded icon={<SidebarSimpleIcon size={18} aria-hidden="true" />} onClick={toggleSidebar} /></Tooltip></div>
            {slots?.sidebarTop}
            {history}
          </aside>}
    <div className="agent-chat-main">
    {chatFirst ? <header className="agent-chat-header">
        {screens.md === false && <Tooltip title="Conversations"><Button type="text" aria-label="Conversations" aria-expanded={historyOpen} icon={<ListIcon size={18} aria-hidden="true" />} onClick={() => setHistoryOpen(true)} /></Tooltip>}
        <h2 title={workspace?.title}>{workspace?.title || 'New chat'}</h2>
        {screens.md === false && <Tooltip title="New chat"><Button type="text" aria-label="New chat" icon={<PlusIcon size={18} aria-hidden="true" />} disabled={busy || disabled} onClick={() => openWorkspace()} /></Tooltip>}
        {slots.headerActions}
      </header>
      : screens.md === false && <div className="agent-workspace-toolbar"><Button onClick={() => setHistoryOpen(true)} aria-expanded={historyOpen}>Conversations</Button></div>}
      <RenameChatModal target={renaming} onCancel={() => setRenaming(null)} onRename={rename} />
      <ChatSettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} workspace={workspace} showArchived={showArchived} onShowArchivedChange={setShowArchived}
        refreshDisabled={busy || disabled} onRefresh={() => void run("Refreshing chat list…", async () => { setWorkspaces(await api<AgentWorkspaceSummary[]>(root)); })} />
    {workspace && (pending || (!pendingReady && pendingTurn.checkFailed)) && <PendingTurnPanel pending={pending} storageUnchecked={!pendingReady} unknown={pendingTurn.unknown}
      disabled={disabled || !!operation} retryUnavailable={unavailable}
      onCheck={turn => void run('Checking persisted turn…', async () => { await reconcilePending(turn); })}
      onRetry={turn => void run('Reconciling exact saved request…', async () => { if (!await reconcilePending(turn)) { if (!connected) await connect(); await submitTurn(turn); } })}
      onDiscard={turn => void run('Resolving unaccepted request…', async () => {
        const result = await api<{ accepted: boolean; resolved?: boolean }>(`${path}/turns/${encodeURIComponent(turn.key)}/abandon`, json({}));
        if (result.accepted) { await reconcilePending(turn); return; }
        if (!result.resolved) throw new Error('Host could not resolve this request. It remains pending.');
        await pendingTurn.settle(turn);
      })}
      onCheckStorage={() => void run('Checking pending storage…', async () => { await pendingTurn.recheck(workspace.id); })} />}
    {(error || runtimeError) && <div className="error-banner" role="alert">{error && <p>{error}</p>}{runtimeError && runtimeError !== error && <p>{runtimeError}</p>}<p>Available edits, files and conversation are preserved. No failed turn is replayed automatically.</p>{workspace && <Button disabled={busy || disabled} onClick={() => void run('Loading saved chat…', async () => { if ((dirty || replyDirty) && !await modal.confirm({ title: 'Replace local editor changes?', content: 'Load the saved chat without merging your local edits or unsent ticket replies. Copy them first if needed. Tab-local attachments remain.', okText: 'Load saved editors', cancelText: 'Keep edits', okButtonProps: { danger: true } })) { setError(error); return; } load(await api<AgentWorkspaceSnapshot>(path), false); })}>Load saved editors…</Button>}</div>}
    {!workspace ? <div className="agent-conversation-empty">{operation ? <><h2>Opening chat</h2><p>Your saved conversation will appear here.</p></> : <><h2>Chat could not be loaded</h2><p>Retry loading the selected conversation.</p><Button disabled={disabled} onClick={() => { if (locked.current) return; locked.current = true; setError(''); setOperation('Loading chats…'); setLoadAttempt(current => current + 1); }}>Retry loading chat</Button></>}</div> : <div className="agent-workspace-columns agent-workspace-columns-discussion">
      <section className="agent-ticket-draft" aria-label="Persistent discussion">
        {search.has('request') && <p className="notice">Continue the request here. Sending a message doesn’t create or run tickets.</p>}
        {!!snapshot?.activity?.length && <details className="agent-safety-help"><summary>Activity · {snapshot.activity.length}</summary>{snapshot.activity.map((activity, index) => <p key={index}>{activity.type} · {activity.status} · {activity.detail}</p>)}</details>}
        <div className="agent-conversation-viewport">
        <div ref={conversation} className="agent-conversation" role="log" aria-label="Saved drafting conversation" aria-live="polite" aria-relevant="additions text" onScroll={event => { const node = event.currentTarget; setFollowing(node.scrollHeight - node.scrollTop - node.clientHeight < 80); }}>
          {messages.length ? messages.map((item, index) => {
            const result = responseOperations.find(operation => operation.responseIndex === index);
            const inspection = result?.publicationId ? inspections[result.publicationId] : undefined;
            const eligible = eligibleResponseIndices.includes(index);
            const retryText = item.status && index === messages.length - 1 && messages[index - 1]?.role === 'user' && !messages[index - 1].text.startsWith(legacyExtractionPrefix) ? messages[index - 1].text : undefined;
            return <article key={index} className={`agent-message agent-message-${item.role}`}>{item.role !== 'user' && item.model && <header><small>{item.model}{item.thinking ? ` · ${item.thinking}` : ''}</small></header>}<div className="agent-message-content" tabIndex={0}>{chatFirst && !item.text.trim() && item.role !== 'user' && snapshot?.status === 'busy'
                ? <p className="agent-thinking" role="status"><span aria-hidden="true" /><span aria-hidden="true" /><span aria-hidden="true" />Thinking</p>
                : <MessageMarkdown text={asReadable(item.role, displayText(item.role, item.text)) || (item.error ? '' : snapshot?.status === 'busy' ? 'Waiting for agent output…' : '(No text returned)')} attachmentBase={`${path}/attachments/${index}`} />}{item.error && <p className="agent-message-error" role="alert">{item.error}</p>}</div>
              {offerIndex === index && snapshot?.status !== 'busy' && <div className="agent-work-offer" role="group" aria-label="Turn this reply into work">
                <div><strong>{canDelegate ? 'Ready to build this?' : 'Save this as tickets?'}</strong><small>{canDelegate ? 'Tickets start automatically. Agents run with your permissions, outside a sandbox.' : 'Saved as held drafts. Each needs approval before it runs.'}</small></div>
                <Button type="primary" icon={canDelegate ? <RocketLaunchIcon size={16} aria-hidden="true" /> : <TicketIcon size={16} aria-hidden="true" />} disabled={unavailable} onClick={() => createTickets(index, false, undefined, canDelegate)}>{canDelegate ? 'Start work' : 'Create drafts'}</Button>
              </div>}
              {chatFirst && result && (result.state === 'generating' || result.state === 'publishing') && <p className="agent-thinking" role="status"><span aria-hidden="true" /><span aria-hidden="true" /><span aria-hidden="true" />{result.state === 'generating' ? 'Writing tickets' : 'Saving tickets'}</p>}
              {chatFirst && result && (result.state === 'clarification' || result.state === 'interrupted' || result.state === 'blocked') && <div className="agent-work-offer agent-work-attention" role="group" aria-label="Ticket creation needs you">
                <div><strong>{result.state === 'clarification' ? 'A few questions first' : 'Ticket creation stopped'}</strong><small>{result.state === 'clarification' ? result.questions?.[0] : result.error || 'Inspect what was saved before retrying.'}</small></div>
                <Button icon={<TicketIcon size={16} aria-hidden="true" />} disabled={disabled || !!operation} onClick={() => openTicketResponse(index)}>{result.state === 'clarification' ? 'Answer' : 'Review'}</Button>
              </div>}
              {chatFirst && result && !!result.tickets.length && slots.renderTickets?.(result)}
              {item.role === 'assistant' && !!item.text.trim() && <div className="agent-response-actions">
                {!result && eligible && offerIndex !== index && (taskMode
                  ? <Button size="small" icon={<TicketIcon size={16} aria-hidden="true" />} disabled={unavailable} onClick={() => void confirmCreateTickets(index)}>{taskAction}</Button>
                  : <Tooltip title="Create tickets"><Button type="text" aria-label="Create tickets" icon={<TicketIcon size={18} aria-hidden="true" />} disabled={unavailable} onClick={() => void confirmCreateTickets(index)} /></Tooltip>)}
                {result && (() => {
                  const label = `Tickets · ${result.state === 'generating' ? 'Generating…' : result.state === 'publishing' ? 'Saving…' : result.state === 'complete' ? 'Saved' : 'Needs attention'}`;
                  return <Tooltip title={label}><Button type="text" aria-label={label} icon={<TicketIcon size={18} weight="fill" aria-hidden="true" />} loading={result.state === 'generating' || result.state === 'publishing'} danger={result.state !== 'generating' && result.state !== 'publishing' && result.state !== 'complete'} disabled={disabled || !!operation} onClick={() => openTicketResponse(index)} /></Tooltip>;
                })()}
                <Tooltip title={copiedIndex === index ? 'Copied' : 'Copy'}><Button type="text" aria-label="Copy response" icon={<CopyIcon size={18} aria-hidden="true" />} onClick={() => void copyResponse(index)} /></Tooltip>
                {retryText !== undefined && <Tooltip title="Retry"><Button type="text" aria-label="Retry last message" icon={<ArrowClockwiseIcon size={18} aria-hidden="true" />} disabled={unavailable || !!pending || !pendingReady} onClick={() => send(undefined, retryText)} /></Tooltip>}
                <TicketCreationModal open={ticketResponse === index} onClose={() => setTicketResponse(undefined)} ticketListPath={ticketListPath} taskAction={taskMode ? taskAction : 'Create tickets'} source={item.text}
                  result={result} inspection={inspection} operation={operation} error={error} busy={busy} disabled={disabled} unavailable={unavailable}
                  composer={composer} pendingSend={!!pending} generationModels={generationModels} generationModel={generationModel} generationThinking={generationThinking}
                  onThinkingChange={setGenerationThinking} onDiscoverModels={model => discoverGenerationModels(index, model)} onRetry={selection => createTickets(index, true, selection)}
                  onCheck={checkTicketCreation} onInspect={id => inspectPublication(id, 'Inspecting publication…')}
                  onResume={id => void run('Resuming publication…', async () => { await api(`${path}/batch-operations/${encodeURIComponent(id)}/recover`, json({ confirm: true })); await checkTicketStatus(); })} />
              </div>}
            </article>;
          }) : chatFirst ? <div className="agent-conversation-empty agent-chat-welcome">
            <SparkleIcon size={28} aria-hidden="true" />
            <h2>{slots.greeting ?? 'What should we work on?'}</h2>
            {composer}
            {!!slots.suggestions?.length && <div className="agent-suggestions" role="group" aria-label="Suggestions">{slots.suggestions.map(text => <Button key={text} icon={<SparkleIcon size={16} aria-hidden="true" />} disabled={unavailable} onClick={() => setPrompt(text)}>{text}</Button>)}</div>}
            <p>{canDelegate ? 'Chatting never starts work. Choose Start work on a reply when you\'re ready.' : 'Chatting never creates tickets. Save a reply as drafts when you\'re ready.'}</p>
          </div> : <div className="agent-conversation-empty"><h2>What would you like to change?</h2><p>Discuss an idea, explore the repository or work through a plan.</p><p>{taskMode ? `Sending a message never creates tickets. Choose ${taskAction} on a saved reply when you’re ready.` : 'Create tickets from a completed response when you are ready. Saved tickets stay held until you approve each revision.'}</p></div>}
        </div>
        {!operation && (snapshot?.status === 'failed' || snapshot?.status === 'stopped') && <div className="agent-floating-status">
          <Tag role="status" aria-live="polite">{snapshot.status === 'failed' ? 'Failed' : 'Disconnected'}</Tag>
        </div>}
        {!following && <div className="agent-floating-controls"><Button aria-label="Jump to latest" title="Jump to latest" icon={<ArrowDownIcon size={16} aria-hidden="true" />} onClick={() => { setFollowing(true); if (conversation.current) conversation.current.scrollTop = conversation.current.scrollHeight; }}>Latest</Button></div>}
        </div>
        {!clarifying && (!chatFirst || messages.length > 0) && composer}
      </section>
      <InterruptedPublications batchOperations={batchOperations} responseOperations={responseOperations} inspections={inspections} disabled={busy || disabled}
        onInspect={id => inspectPublication(id, 'Inspecting saved publication…')}
        onResume={id => void run('Resuming saved publication…', async () => { await api(`${path}/batch-operations/${encodeURIComponent(id)}/recover`, json({ confirm: true })); const value = await api<AgentWorkspaceSnapshot>(path); setBatchOperations(value.batchOperations ?? []); })} />
    </div>}
    </div>
    {slots?.aside}
  </section>;
}
