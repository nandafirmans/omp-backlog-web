import type { Repo } from '../../shared/contracts';
import { HttpError, json } from '../http/http';
import { completions } from '../tickets/completions';
import { inspectWorkspaceHandoff } from '../runtime/index';
import { handleAgentWorkspaceRequest } from '../drafting/agent-workspaces';
import { handleTaskRequest } from '../drafting/task-requests';
import { commitWorkspace, discardWorkspace, draftCommitMessage, previewWorkspace, reviewWorkspace, workspaceOperation } from '../workspace/workspace-commit';
import { checkSuggestions, saveCompletionPolicy, trialCheck } from '../autonomy/autonomy-policy';
import { assertWorkspaceIdentity, claimedWorkspaceConflict } from '../workspace/workspace-identity';
import type { RouteContext } from './context';
import { body, permittedPath } from './context';
import { repoTicketRoutes } from './tickets';

/** Repository mode, completion policy and workspace review/commit/reconcile. Resolves undefined when no route here matches. */
export async function repoRoutes(ctx: RouteContext): Promise<Response | undefined> {
  const { store, runtime, request, url, segments } = ctx;
  if (segments[1] === 'repos' && segments[2]) {
    const repo = store.get('repos', segments[2]); if (!repo) throw new HttpError(404, 'Repository not found');
    if (segments[3] === 'task-requests') {
      await permittedPath(store, repo.path);
      return handleTaskRequest(store, repo, request, segments, runtime.wake);
    }
    if (segments[3] === 'agent-workspaces') {
      await permittedPath(store, repo.path);
      return await handleAgentWorkspaceRequest(store, repo, request, segments, runtime.wake);
    }
    if (['drafts', 'assisted-prepare', 'assisted-create'].includes(segments[3])) throw new HttpError(410, 'The legacy drafting and publication workflow was removed. Open Create with agent and use Create tickets beneath a completed response.');
    if (segments[3] === 'completions' && segments.length === 4 && request.method === 'GET') {
      const path = await permittedPath(store, repo.path);
      return json(await completions(path, repo.git, store.dataDir, url.searchParams.get('kind'), url.searchParams.get('q') || ''));
    }
    if (segments.length === 3 && request.method === 'PATCH') { const input = await body(request); if (!['paused', 'approved', 'automatic'].includes(String(input.mode))) throw new HttpError(400, 'Invalid execution mode'); const mode = input.mode as Repo['mode']; const updated = { ...(store.get('repos', repo.id) ?? repo), mode }; store.save('repos', updated); runtime.wake(); return json(updated); }
    if (segments.length === 4 && segments[3] === 'check-trial' && request.method === 'POST') { const input = await body(request); await permittedPath(store, repo.path); return json(await trialCheck(store, repo, input)); }
    if (segments.length === 4 && segments[3] === 'check-suggestions' && request.method === 'GET') return json(await checkSuggestions(await permittedPath(store, repo.path)));
    if (segments.length === 4 && segments[3] === 'completion' && request.method === 'PATCH') {
      const input = await body(request);
      await permittedPath(store, repo.path);
      const updated = await saveCompletionPolicy(store, repo, input);
      runtime.wake();
      return json(updated);
    }
    if (segments.length === 4 && segments[3] === 'workspace-commit-message' && request.method === 'POST') {
      const input = await body(request);
      await permittedPath(store, repo.path);
      // No workspace lock: generation only reads the saved review and may take a while.
      return json(await draftCommitMessage(store, repo, input));
    }
    if (segments.length === 4 && ['workspace-preview', 'workspace-review', 'workspace-commit', 'workspace-discard'].includes(segments[3]) && request.method === 'POST') {
      const input = await body(request);
      await permittedPath(store, repo.path);
      return await workspaceOperation(store, repo.id, async () => {
        if (segments[3] === 'workspace-preview') return json(await previewWorkspace(store, repo, input.handoffId));
        if (segments[3] === 'workspace-review') return json(await reviewWorkspace(store, repo, input.handoffId));
        if (segments[3] === 'workspace-discard') return json(await discardWorkspace(store, repo, input));
        return json(await commitWorkspace(store, repo, input));
      });
    }
    if (segments.length === 4 && segments[3] === 'reconcile-workspace' && request.method === 'POST') {
      return await workspaceOperation(store, repo.id, async identity => {
      const input = await body(request);
      if (!repo.handoff || input.handoffId !== repo.handoff.id) throw new HttpError(409, 'Workspace handoff changed; review the current gate');
      const claimed = () => claimedWorkspaceConflict(store, repo, identity);
      if (claimed()) throw new HttpError(409, 'Stop or finish owned work before reconciling the workspace');
      await permittedPath(store, repo.path);
      await assertWorkspaceIdentity(repo, identity);
      const handoff = await inspectWorkspaceHandoff(repo, repo.handoff.runId);
      await assertWorkspaceIdentity(repo, identity);
      const current = store.get('repos', repo.id);
      if (!current?.handoff || current.handoff.id !== input.handoffId || claimed()) throw new HttpError(409, 'Workspace state changed during inspection; review again');
      if (handoff) {
        store.save('repos', { ...current, handoff: { ...handoff, id: current.handoff.id, continueTicketId: current.handoff.continueTicketId } });
        throw new HttpError(409, 'Workspace still needs operator reconciliation. No files changed by this check.');
      }
      const updated: Repo = { ...current, handoff: undefined };
      store.save('repos', updated); runtime.wake(); return json(updated);
      });
    }
    if (segments[3] === 'tickets') return await repoTicketRoutes(ctx, repo);
  }
  return undefined;
}
