import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import type { Repo, WorkspaceReview } from '../../../shared/contracts';

// Registered per file, not preloaded: server tests must keep Bun's own fetch/Request globals.
GlobalRegistrator.register({ url: 'http://localhost/projects/repo/review' });

// CodeMirror's merge view is not under test here; render the diff target only.
mock.module('./WorkspaceDiff', () => ({ default: ({ path }: { path: string }) => <div>Diff of {path}</div> }));

const { cleanup, configure, fireEvent, render, waitFor } = await import('@testing-library/react');
// antd renders slowly under happy-dom; failure output stays short instead of dumping the DOM.
configure({ asyncUtilTimeout: 4000, getElementError: message => new Error(message ?? 'Element query failed') });
const { createMemoryRouter, RouterProvider } = await import('react-router');
const { default: WorkspaceCommit } = await import('./WorkspaceCommit');

afterEach(() => { cleanup(); });
afterAll(async () => {
  // Let React's scheduler drain before the DOM globals disappear.
  await new Promise(resolve => setTimeout(resolve, 50));
  await GlobalRegistrator.unregister();
});
beforeAll(() => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});

const repo: Repo = { id: 'repo', name: 'demo', path: '/tmp/demo', git: true, mode: 'paused', lastStarted: 0, handoff: { id: 'h1', runId: null, detected: 1, files: [], reason: 'dirty' } };
const base = '/api/repos/repo';

function review(files: WorkspaceReview['files']): WorkspaceReview {
  return { id: 'r1', head: 'abcdef0123456789', files };
}

interface Call { path: string; method: string; body?: unknown }

/** Fake host: routes by method + path; records every call so tests can assert nothing unexpected was sent. */
function fakeApi(routes: Record<string, () => unknown>) {
  const calls: Call[] = [];
  const api = async <T,>(path: string, init?: RequestInit): Promise<T> => {
    const method = init?.method ?? 'GET';
    calls.push({ path, method, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    const handler = routes[`${method} ${path}`];
    if (!handler) throw new Error(`Unexpected ${method} ${path}`);
    return await handler() as T;
  };
  return { api, calls };
}

function renderCommit(api: ReturnType<typeof fakeApi>['api'], onCommitted = async () => undefined) {
  const router = createMemoryRouter([
    { path: '/projects/repo/review', element: <WorkspaceCommit repo={repo} api={api} disabled={false} onCommitted={onCommitted} /> },
    { path: '/projects/repo', element: <p>Board page</p> },
  ], { initialEntries: ['/projects/repo/review'] });
  return { ...render(<RouterProvider router={router} />), router };
}

const recheckRefused = () => { throw new Error('Git is not clean.'); };

describe('WorkspaceCommit', () => {
  test('commits only the selected files after explicit confirmation', async () => {
    const committed: string[] = [];
    const { api, calls } = fakeApi({
      [`POST ${base}/workspace-review`]: () => review([
        { path: 'src/a.ts', status: ' M', before: 'a', after: 'b' },
        { path: 'notes.txt', status: '??', after: 'new' },
      ]),
      [`POST ${base}/workspace-commit`]: () => ({ commit: '0123456789abcdef' }),
      [`POST ${base}/reconcile-workspace`]: recheckRefused,
    });
    const view = renderCommit(api, async () => { committed.push('refresh'); });
    fireEvent.click(await view.findByLabelText('List'));
    fireEvent.click(await view.findByLabelText('Include src/a.ts in commit'));
    fireEvent.change(view.getByLabelText('Commit message'), { target: { value: 'Fix a\n\nbody' } });
    fireEvent.click(view.getByText('Review commit'));
    expect(view.getByText('Commit 1 file?')).toBeTruthy();
    fireEvent.click(view.getByText('Confirm commit'));
    await view.findByText('Commit created');
    await view.findByText(/Automatic recheck did not release the gate/);
    expect(view.getByText('Fix a')).toBeTruthy();
    expect(calls.map(call => call.path)).toEqual([`${base}/workspace-review`, `${base}/workspace-commit`, `${base}/reconcile-workspace`]);
    expect(calls[1].body).toEqual({ handoffId: 'h1', reviewId: 'r1', files: ['src/a.ts'], message: 'Fix a\n\nbody', confirm: true });
    expect(committed).toEqual(['refresh']);
  });

  test('Include all skips files that need terminal review', async () => {
    const { api } = fakeApi({
      [`POST ${base}/workspace-review`]: () => review([
        { path: 'a.ts', status: ' M', before: 'a', after: 'b' },
        { path: '.env', status: '??', blocked: 'Sensitive filename' },
      ]),
    });
    const view = renderCommit(api);
    fireEvent.click(await view.findByLabelText('List'));
    fireEvent.click(view.getByLabelText('Include all eligible files'));
    expect((view.getByLabelText('Include a.ts in commit') as HTMLInputElement).checked).toBe(true);
    const blocked = view.getByLabelText('Include .env in commit') as HTMLInputElement;
    expect([blocked.checked, blocked.disabled]).toEqual([false, true]);
    expect(view.getByText('1/2')).toBeTruthy();
  });

  test('discards selected files only after the confirmation dialog', async () => {
    const { api, calls } = fakeApi({
      [`POST ${base}/workspace-review`]: () => review([{ path: 'a.ts', status: ' M', before: 'a', after: 'b' }]),
      [`POST ${base}/workspace-discard`]: () => ({ files: 1, backup: '/data/backups/1' }),
      [`POST ${base}/reconcile-workspace`]: recheckRefused,
    });
    const view = renderCommit(api);
    fireEvent.click(await view.findByLabelText('List'));
    fireEvent.click(view.getByLabelText('Include a.ts in commit'));
    fireEvent.click(view.getByText('Discard selected…'));
    await view.findAllByText('Discard changes in 1 file?');
    expect(calls.some(call => call.path.endsWith('/workspace-discard'))).toBe(false);
    fireEvent.click(view.getAllByText('Discard 1 file')[0]);
    await view.findByText('Changes discarded');
    expect(view.getByText('/data/backups/1')).toBeTruthy();
    expect(calls.find(call => call.path.endsWith('/workspace-discard'))?.body).toEqual({ handoffId: 'h1', reviewId: 'r1', files: ['a.ts'], confirm: true });
  });

  test('a clean review rechecks automatically and returns to the board', async () => {
    const { api, calls } = fakeApi({
      [`POST ${base}/workspace-review`]: () => review([]),
      [`POST ${base}/reconcile-workspace`]: () => ({}),
    });
    const view = renderCommit(api);
    await view.findByText('Board page');
    expect(calls.map(call => call.path)).toEqual([`${base}/workspace-review`, `${base}/reconcile-workspace`]);
    expect(calls[1].body).toEqual({ handoffId: 'h1' });
  });

  test('leaving with an unsaved draft asks first', async () => {
    const { api } = fakeApi({ [`POST ${base}/workspace-review`]: () => review([{ path: 'a.ts', status: ' M', before: 'a', after: 'b' }]) });
    const view = renderCommit(api);
    fireEvent.change(await view.findByLabelText('Commit message'), { target: { value: 'wip' } });
    fireEvent.click(view.getByText('Back to board'));
    await view.findByText('Discard commit draft?');
    fireEvent.click(view.getByText('Keep reviewing'));
    await waitFor(() => expect(view.router.state.location.pathname).toBe('/projects/repo/review'));
    fireEvent.click(view.getByText('Back to board'));
    fireEvent.click(await view.findByText('Discard draft'));
    await view.findByText('Board page');
  });
});
