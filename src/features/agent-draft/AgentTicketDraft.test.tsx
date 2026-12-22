import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import type { ComponentProps } from 'react';
import type { AgentWorkspace, AgentWorkspaceSnapshot, ResponseOperation } from '../../../shared/agent-workspace-contracts';
import type { DraftMessage } from '../../../shared/drafting-contracts';
import type { PendingAgentTurn } from './pendingAgentTurn';

// Registered per file, not preloaded: server tests must keep Bun's own fetch/Request globals.
GlobalRegistrator.register({ url: 'http://localhost/projects/repo/tickets/new/agent' });

// IndexedDB is not available in happy-dom; keep pending Sends in memory instead.
const storedTurns = new Map<string, PendingAgentTurn>();
const real = await import('./pendingAgentTurn');
mock.module('./pendingAgentTurn', () => ({
  ...real,
  readPendingTurn: async (workspaceId: string) => storedTurns.get(workspaceId),
  storePendingTurn: async (turn: PendingAgentTurn) => {
    if (storedTurns.has(turn.workspaceId)) throw new Error('Another tab has a pending Send.');
    storedTurns.set(turn.workspaceId, turn);
  },
  clearPendingTurn: async (turn: PendingAgentTurn) => {
    if (storedTurns.get(turn.workspaceId)?.key === turn.key) storedTurns.delete(turn.workspaceId);
  },
}));

const { cleanup, configure, fireEvent, render, waitFor, within } = await import('@testing-library/react');
// antd renders slowly under happy-dom; failure output stays short instead of dumping the DOM.
configure({ asyncUtilTimeout: 4000, getElementError: message => new Error(message ?? 'Element query failed') });
const { MemoryRouter } = await import('react-router');
const { default: AgentTicketDraft } = await import('./AgentTicketDraft');

afterEach(() => { cleanup(); storedTurns.clear(); localStorage.clear(); });
afterAll(async () => {
  // Let React's scheduler drain before the DOM globals disappear.
  await new Promise(resolve => setTimeout(resolve, 50));
  await GlobalRegistrator.unregister();
});
beforeAll(() => {
  // antd's responsive observers need matchMedia listeners; happy-dom's are enough, ResizeObserver is not always present.
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});

const root = '/api/repos/repo/agent-workspaces';

function workspace(overrides: Partial<AgentWorkspace> = {}): AgentWorkspace {
  return {
    id: 'w1', repoId: 'repo', title: 'Checkout plan', createdAt: 1, updatedAt: 1, archived: false, version: 1, prompt: '',
    ticketMarkdown: '', currentPlanRevisionId: null, planRevisions: [], messages: [], model: null, thinking: '',
    proposalSets: [], researchReferences: [], extraction: null, ...overrides,
  };
}

interface Call { path: string; method: string }

/** Fake host: routes by method + path; records every call so tests can assert nothing unexpected was sent. */
function fakeApi(routes: Record<string, (init?: RequestInit) => unknown>) {
  const calls: Call[] = [];
  const api = async <T,>(path: string, init?: RequestInit): Promise<T> => {
    const method = init?.method ?? 'GET';
    calls.push({ path, method });
    const handler = routes[`${method} ${path}`];
    if (!handler) throw new Error(`Unexpected ${method} ${path}`);
    return await handler(init) as T;
  };
  return { api, calls };
}

function snapshot(value: Partial<AgentWorkspaceSnapshot> & { messages?: DraftMessage[]; responseOperations?: ResponseOperation[] } = {}): AgentWorkspaceSnapshot {
  const { messages = [], ...rest } = value;
  return { workspace: workspace({ messages }), draft: null, ...rest };
}

function renderDraft(api: ComponentProps<typeof AgentTicketDraft>['api'], props: Partial<ComponentProps<typeof AgentTicketDraft>> = {}) {
  return render(<MemoryRouter>
    <AgentTicketDraft repoId="repo" api={api} files={[]} onUpload={async () => []} onClearFiles={() => undefined}
      onBeforeWorkspaceChange={async () => true} onDirtyChange={() => undefined} onBusyChange={() => undefined} {...props} />
  </MemoryRouter>);
}

describe('AgentTicketDraft', () => {
  test('opens the remembered chat and lists saved conversations', async () => {
    const { api } = fakeApi({
      [`GET ${root}`]: () => [workspace()],
      [`GET ${root}/w1`]: () => snapshot({ messages: [{ role: 'user', text: 'Plan checkout' }, { role: 'assistant', text: 'Here is a plan.' }] }),
    });
    const view = renderDraft(api);
    await waitFor(() => expect(view.getByText('Here is a plan.')).toBeTruthy());
    expect(within(view.getByRole('navigation', { name: 'Saved conversations' })).getByText('Checkout plan')).toBeTruthy();
  });

  test('renames a chat with the trimmed title and saved version', async () => {
    const bodies: unknown[] = [];
    const { api } = fakeApi({
      [`GET ${root}`]: () => [workspace()],
      [`GET ${root}/w1`]: () => snapshot(),
      [`PATCH ${root}/w1`]: init => {
        bodies.push(JSON.parse(String(init?.body)));
        return snapshot({ workspace: workspace({ title: 'Payments plan', version: 2 }) });
      },
    });
    const view = renderDraft(api);
    fireEvent.click(await view.findByRole('button', { name: 'Options for Checkout plan' }));
    fireEvent.click(await view.findByText('Rename…'));
    const input = await view.findByRole('textbox', { name: 'Chat title' });
    fireEvent.change(input, { target: { value: '  Payments plan ' } });
    fireEvent.click(view.getByRole('button', { name: 'Rename' }));
    await waitFor(() => expect(view.getAllByText('Payments plan').length).toBeGreaterThan(0));
    expect(bodies).toEqual([{ version: 1, title: 'Payments plan' }]);
  });
});

function storedTurn(text = 'Plan checkout') {
  const body = new FormData();
  body.set('prompt', text); body.set('intent', 'discussion');
  const turn = real.pendingAgentTurn('w1', body);
  storedTurns.set('w1', turn);
  return turn;
}

const conversation: DraftMessage[] = [{ role: 'user', text: 'Plan checkout' }, { role: 'assistant', text: 'Here is a plan.' }];

describe('pending Send recovery', () => {
  test('clears a saved Send the host already accepted without resending it', async () => {
    const turn = storedTurn();
    const { api, calls } = fakeApi({
      [`GET ${root}`]: () => [workspace()],
      [`GET ${root}/w1`]: () => snapshot({ messages: conversation }),
      [`GET ${root}/w1/turns/${turn.key}`]: () => ({ accepted: true }),
    });
    const view = renderDraft(api);
    await waitFor(() => expect(view.getByRole('complementary', { name: 'Pending Send recovery' })).toBeTruthy());
    await waitFor(() => expect(view.queryByRole('complementary', { name: 'Pending Send recovery' }) === null).toBe(true));
    expect(storedTurns.size).toBe(0);
    expect(calls.some(call => call.path.endsWith('/session/turn'))).toBe(false);
  });

  test('retries an unconfirmed Send with its original idempotency key', async () => {
    const turn = storedTurn();
    const sent: (string | null)[] = [];
    const { api } = fakeApi({
      [`GET ${root}`]: () => [workspace()],
      [`GET ${root}/w1`]: () => snapshot({ messages: conversation }),
      [`GET ${root}/w1/turns/${turn.key}`]: () => ({ accepted: sent.length > 0 }),
      [`POST ${root}/w1/connect`]: () => snapshot({ messages: conversation, draft: { id: 'd', status: 'idle', models: [], model: null, thinking: '', thinkingLevels: [], messages: conversation, error: '' } }),
      [`POST ${root}/w1/session/turn`]: init => {
        sent.push(new Headers(init?.headers).get('Idempotency-Key'));
        return { id: 'd', status: 'idle', models: [], model: null, thinking: '', thinkingLevels: [], messages: conversation, error: '', acceptedTurnKey: turn.key };
      },
    });
    const view = renderDraft(api);
    const retry = await view.findByRole('button', { name: 'Retry exact saved request' });
    await waitFor(() => expect((retry as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(retry);
    await waitFor(() => expect(storedTurns.size).toBe(0));
    expect(sent).toEqual([turn.key]);
  });

  test('discards an unaccepted Send only after the host records the rejection', async () => {
    const turn = storedTurn();
    let resolved = false;
    const { api } = fakeApi({
      [`GET ${root}`]: () => [workspace()],
      [`GET ${root}/w1`]: () => snapshot({ messages: conversation }),
      [`GET ${root}/w1/turns/${turn.key}`]: () => ({ accepted: false }),
      [`POST ${root}/w1/turns/${turn.key}/abandon`]: () => ({ accepted: false, resolved }),
    });
    const view = renderDraft(api);
    const discard = await view.findByRole('button', { name: 'Discard unaccepted request' });
    await waitFor(() => expect((discard as HTMLButtonElement).disabled).toBe(false));

    fireEvent.click(discard);
    await view.findByText('Host could not resolve this request. It remains pending.');
    expect(storedTurns.get('w1')?.key).toBe(turn.key);

    resolved = true;
    fireEvent.click(view.getByRole('button', { name: 'Discard unaccepted request' }));
    await waitFor(() => expect(view.queryByRole('complementary', { name: 'Pending Send recovery' }) === null).toBe(true));
    expect(storedTurns.size).toBe(0);
  });
});

describe('ticket creation window', () => {
  const inspect = `GET ${root}/w1/batch-operations/pub-1/inspect`;

  test('links saved tickets that stay held from execution', async () => {
    const { api } = fakeApi({
      [`GET ${root}`]: () => [workspace()],
      [`GET ${root}/w1`]: () => snapshot({ messages: conversation, responseOperations: [{ responseIndex: 1, state: 'complete', tickets: [{ key: 'k', id: 'T-1', title: 'Add checkout' }] }] }),
    });
    const view = renderDraft(api);
    fireEvent.click(await view.findByRole('button', { name: 'Tickets · Saved' }));
    await view.findByText('Tickets saved');
    expect(view.getByText(/Saved and held from execution/)).toBeTruthy();
    expect(view.getByRole('link', { name: 'T-1 · Add checkout' }).getAttribute('href')).toBe('/projects/repo/tickets/T-1');
  });

  test.each([
    ['automatic', 'Delegate task', { delegate: true }, /Saved and released under Automatic permission/],
    ['paused', 'Prepare task', {}, /Saved and held from execution/],
  ] as const)('confirms a saved response action in %s mode before creating tickets', async (taskMode, action, expected, outcome) => {
    const saved = snapshot({ messages: conversation, eligibleResponseIndices: [1] });
    const received: unknown[] = [];
    const { api } = fakeApi({
      [`GET ${root}`]: () => [workspace()],
      [`GET ${root}/w1`]: () => saved,
      [`POST ${root}/w1/responses/1/tickets`]: init => {
        received.push(JSON.parse(String(init?.body)));
        return snapshot({ messages: conversation, responseOperations: [{ responseIndex: 1, state: 'complete', released: taskMode === 'automatic', tickets: [{ key: 'k', id: 'T001', title: 'Add checkout' }] }] });
      },
    });
    const view = renderDraft(api, { taskMode });
    fireEvent.click(await view.findByRole('button', { name: action }));
    const dialog = await view.findByRole('dialog');
    expect(received).toEqual([]);
    fireEvent.click(within(dialog).getByRole('button', { name: action }));
    await view.findByText(outcome);
    expect(received).toEqual([expected]);
    expect(view.getByRole('link', { name: 'T001 · Add checkout' }).getAttribute('href')).toBe('/agent/repo/tickets/T001');
  });

  test('resumes an interrupted publication only after inspection says it is safe', async () => {
    let safe = false;
    const recovered: unknown[] = [];
    const operation: ResponseOperation = { responseIndex: 1, state: 'interrupted', publicationId: 'pub-1', error: 'Host restarted', tickets: [] };
    const { api } = fakeApi({
      [`GET ${root}`]: () => [workspace()],
      [`GET ${root}/w1`]: () => snapshot({ messages: conversation, responseOperations: [operation] }),
      [inspect]: () => ({ confirmation: 'c', state: 'publishing', safeToResume: safe, reasons: safe ? [] : ['Tickets changed since generation.'] }),
      [`POST ${root}/w1/batch-operations/pub-1/recover`]: init => { recovered.push(JSON.parse(String(init?.body))); return {}; },
    });
    const view = renderDraft(api);
    fireEvent.click(await view.findByRole('button', { name: 'Tickets · Needs attention' }));
    await view.findByText('Generation interrupted');
    expect(view.getByText('Host restarted')).toBeTruthy();

    fireEvent.click(view.getByRole('button', { name: 'Inspect recovery' }));
    await view.findByText(/Not safe to resume/);
    expect(view.queryByRole('button', { name: 'Resume same publication' }) === null).toBe(true);

    safe = true;
    fireEvent.click(view.getByRole('button', { name: 'Inspect recovery' }));
    fireEvent.click(await view.findByRole('button', { name: 'Resume same publication' }));
    await waitFor(() => expect(recovered).toEqual([{ confirm: true }]));
  });

  test('offers retries for an interrupted generation that saved nothing', async () => {
    const { api } = fakeApi({
      [`GET ${root}`]: () => [workspace()],
      [`GET ${root}/w1`]: () => snapshot({ messages: conversation, responseOperations: [{ responseIndex: 1, state: 'interrupted', tickets: [] }] }),
    });
    const view = renderDraft(api);
    fireEvent.click(await view.findByRole('button', { name: 'Tickets · Needs attention' }));
    await view.findByText('Generation interrupted');
    expect(view.getByRole('button', { name: 'Retry same model' })).toBeTruthy();
    expect(view.getByText('Change generation model')).toBeTruthy();
    expect(view.queryByRole('button', { name: 'Inspect recovery' }) === null).toBe(true);
  });
});

describe('interrupted saved publications', () => {
  test('resumes a blocked publication only after inspection says it is safe', async () => {
    const publication = {
      confirmation: 'c', publicationId: 'p1', workspaceId: 'w1', reviewId: 'r', reviewVersion: 1, proposalSetId: null, sourcePlanRevisionId: null,
      state: 'blocked' as const, mode: 'paused' as const, expires: 0, error: 'Disk full', tickets: [{ key: 'k', id: 'T-7', markdown: '', dependencies: [] }],
    };
    let recovered = false;
    const { api, calls } = fakeApi({
      [`GET ${root}`]: () => [workspace()],
      [`GET ${root}/w1`]: () => snapshot({ batchOperations: recovered ? [{ ...publication, state: 'complete' }] : [publication] }),
      [`GET ${root}/w1/batch-operations/p1/inspect`]: () => ({ confirmation: 'c', state: 'blocked', safeToResume: true, reasons: [] }),
      [`POST ${root}/w1/batch-operations/p1/recover`]: () => { recovered = true; return {}; },
    });
    const view = renderDraft(api);
    await view.findByText('T-7 · blocked · Disk full');
    expect(view.queryByText('Resume same publication') === null).toBe(true);
    fireEvent.click(view.getByText('Inspect recovery'));
    fireEvent.click(await view.findByText('Resume same publication'));
    await waitFor(() => expect(view.queryByText('Interrupted saved publications') === null).toBe(true));
    expect(calls.filter(call => call.method === 'POST').map(call => call.path)).toEqual([`${root}/w1/batch-operations/p1/recover`]);
   });
});

describe('chat-first layout', () => {
  const slots = (extra: Partial<NonNullable<ComponentProps<typeof AgentTicketDraft>['slots']>> = {}) => ({
    greeting: 'What should we build in repo?', suggestions: ['Give me a tour'],
    renderTickets: (operation: ResponseOperation) => <p>Cards: {operation.tickets.map(ticket => ticket.id).join(', ')}</p>, ...extra,
  });

  test('greets an empty chat with the composer and fills a suggestion without sending', async () => {
    const { api, calls } = fakeApi({ [`GET ${root}`]: () => [], [`POST ${root}`]: () => snapshot() });
    const view = renderDraft(api, { taskMode: 'automatic', slots: slots() });
    await view.findByText('What should we build in repo?');
    expect(view.getByText(/Chatting never starts work/)).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: /Give me a tour/ }));
    expect(calls.some(call => call.path.includes('/messages'))).toBe(false);
  });

  test.each([
    ['automatic', 'Start work', { delegate: true }],
    ['paused', 'Create drafts', {}],
  ] as const)('starts %s work from the inline offer and shows the saved tickets in the thread', async (taskMode, action, expected) => {
    const received: unknown[] = [];
    const { api } = fakeApi({
      [`GET ${root}`]: () => [workspace()],
      [`GET ${root}/w1`]: () => snapshot({ messages: conversation, eligibleResponseIndices: [1] }),
      [`POST ${root}/w1/responses/1/tickets`]: init => {
        received.push(JSON.parse(String(init?.body)));
        return snapshot({ messages: conversation, responseOperations: [{ responseIndex: 1, state: 'complete', released: taskMode === 'automatic', tickets: [{ key: 'k', id: 'T001', title: 'Add checkout' }] }] });
      },
    });
    const view = renderDraft(api, { taskMode, slots: slots() });
    fireEvent.click(await view.findByRole('button', { name: action }));
    await view.findByText('Cards: T001');
    expect(received).toEqual([expected]);
    expect(view.queryByRole('dialog')).toBeNull();
    expect(view.queryByRole('button', { name: action })).toBeNull();
  });

  test('asks for attention inline when ticket creation needs answers', async () => {
    const { api } = fakeApi({
      [`GET ${root}`]: () => [workspace()],
      [`GET ${root}/w1`]: () => snapshot({ messages: conversation, responseOperations: [{ responseIndex: 1, state: 'clarification', questions: ['Which export format?'], tickets: [] }] }),
    });
    const view = renderDraft(api, { taskMode: 'automatic', slots: slots() });
    await view.findByText('A few questions first');
    expect(view.getByText('Which export format?')).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'Answer' }));
    await view.findByRole('dialog');
  });

  test('keeps the reason a reply failed visible after the session has stopped', async () => {
    const { api } = fakeApi({
      [`GET ${root}`]: () => [workspace()],
      [`GET ${root}/w1`]: () => snapshot({ messages: [conversation[0]!, { role: 'assistant', text: '', status: 'failed', error: 'Your Claude usage limit was reached (resets 3pm).' }] }),
    });
    const view = renderDraft(api, { taskMode: 'automatic' });
    expect((await view.findByText(/usage limit was reached/)).getAttribute('role')).toBe('alert');
    expect(view.queryByText('(No text returned)')).toBeNull();
  });
  test('keeps the Classic chat free of inline offers and slot content', async () => {
    const { api } = fakeApi({
      [`GET ${root}`]: () => [workspace()],
      [`GET ${root}/w1`]: () => snapshot({ messages: conversation, eligibleResponseIndices: [1] }),
    });
    const view = renderDraft(api, { taskMode: 'automatic' });
    await view.findByText('Here is a plan.');
    expect(view.queryByRole('group', { name: 'Turn this reply into work' })).toBeNull();
    expect(view.getByRole('button', { name: 'Delegate task' })).toBeTruthy();
  });
});
