import type { Repo, Store } from '../../shared/contracts';
import type { TaskRequest, TaskRequestRecord } from '../../shared/task-request';
import { errorMessage } from '../../shared/errors';
import { database, digest } from '../store';
import { HttpError, json } from '../http/http';
import { body } from '../routes/context';
import { redact } from '../runtime/state';
import { publishRequestBatch, recoverRequestBatch } from '../tickets/batch-publication';
import { extractRequest } from './request-extraction';
import { prepareRequestContext } from './drafting';

const workers = new WeakMap<Store, Set<Promise<void>>>();

export async function settleTaskRequests(store: Store) {
  await Promise.all(workers.get(store) ?? []);
}

export function interruptTaskRequests(store: Store) {
  const rows = database(store).query<{ value: string }, []>("SELECT value FROM records WHERE kind='taskRequests' AND json_extract(value,'$.state') IN ('preparing','publishing')").all();
  for (const row of rows) {
    const request: TaskRequestRecord = JSON.parse(row.value);
    request.error = request.publicationId
      ? 'Publication interrupted. Retry to inspect and resume the same batch.'
      : 'Generation interrupted. Retry to start a new attempt.';
    request.state = 'failed';
    store.save('taskRequests', request);
  }
}

export function taskRequestSummaries(store: Store): TaskRequest[] {
  const rows = database(store).query<{ value: string }, []>(`SELECT json_remove(value,'$.context','$.repoPath') AS value
    FROM records WHERE kind='taskRequests' ORDER BY rowid DESC`).all();
  return rows.map(row => JSON.parse(row.value));
}

function readRequest(store: Store, repo: Repo, id: string) {
  const request = store.get('taskRequests', id);
  if (!request || request.repoId !== repo.id || request.repoPath !== repo.path) throw new HttpError(404, 'Task request not found');
  return request;
}

function checkText(text: unknown): asserts text is string {
  if (typeof text !== 'string' || !text.trim() || text.includes('\0') || Buffer.byteLength(text) > 32768) throw new HttpError(400, 'Enter task details within 32 KiB.');
}

function project(store: Store, repo: Repo) {
  const current = store.get('repos', repo.id);
  if (!current || current.path !== repo.path) throw new HttpError(409, 'Project changed. Select the project again.');
  return current;
}

export function submitTaskRequest(store: Store, repo: Repo, input: Record<string, unknown>, wake?: () => void) {
  const { key, prompt, intent } = input;
  if (Object.keys(input).length !== 3 || typeof key !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(key) || (intent !== 'delegate' && intent !== 'prepare')) throw new HttpError(400, 'Expected a task key, prompt and explicit submission intent.');
  checkText(prompt);
  const id = digest(JSON.stringify([repo.id, key]));
  const previous = store.get('taskRequests', id);
  if (previous) {
    if (previous.repoPath !== repo.path || previous.prompt !== prompt || previous.intent !== intent) throw new HttpError(409, 'This key already identifies a different task request.');
    return previous;
  }
  const current = project(store, repo);
  const request: TaskRequestRecord = {
    id, key, prompt, intent, repoId: current.id, repoPath: current.path, createdAt: Date.now(),
    mode: current.mode, modeVersion: current.modeVersion ?? 0,
    state: 'preparing', attempt: 1, tickets: [], questions: [], replies: [],
  };
  return start(store, current, request, wake);
}

function start(store: Store, repo: Repo, request: TaskRequestRecord, wake?: () => void) {
  store.save('taskRequests', request);
  const active = workers.get(store) ?? new Set<Promise<void>>();
  workers.set(store, active);
  const work = generate(store, repo, request).then(result => {
    if (result?.released) wake?.();
  }).catch(error => {
    const current = readRequest(store, repo, request.id);
    if (current.state === 'published') return;
    current.state = 'failed';
    current.error = redact(errorMessage(error));
    store.save('taskRequests', current);
  }).finally(() => active.delete(work));
  active.add(work);
  return request;
}

async function generate(store: Store, repo: Repo, request: TaskRequestRecord) {
  if (request.publicationId) {
    return recoverRequestBatch(store, repo, request);
  }
  if (!request.context) {
    request.context = await prepareRequestContext(store, repo, request.prompt);
    store.save('taskRequests', request);
  }
  const previousTokens = request.tokens ?? 0;
  const result = await extractRequest(store, repo, request, tokens => {
    request.tokens = previousTokens + tokens;
    store.save('taskRequests', request);
  });
  if (result.questions.length) {
    request.questions = result.questions;
    if (request.replies.length >= 2) {
      request.state = 'failed';
      request.error = 'Still missing requirements after two replies. Please add detail in Discuss.';
      request.needsDiscussion = true;
    } else {
      request.state = 'clarification';
    }
    store.save('taskRequests', request);
    return;
  }
  return publishRequestBatch(store, repo, request, result.proposals);
}

function resume(store: Store, repo: Repo, id: string, action: string, input: Record<string, unknown>, wake?: () => void) {
  const request = readRequest(store, repo, id);
  if (request.chatWorkspaceId) throw new HttpError(409, 'This request continues in chat. Sending there does not resume ticket generation.');
  if (request.attempt !== input.attempt || request.needsDiscussion) throw new HttpError(409, 'Request changed. Review its current state.');
  if (action === 'answer' && request.state === 'clarification' && Object.keys(input).length === 2) {
    checkText(input.answer);
    request.replies.push({ questions: request.questions, answer: input.answer });
    request.questions = [];
  } else if (action !== 'retry' || request.state !== 'failed' || Object.keys(input).length !== 1) {
    throw new HttpError(409, 'This action does not match the current request.');
  }
  request.state = request.publicationId ? 'publishing' : 'preparing';
  if (!request.publicationId) request.attempt++;
  delete request.error;
  return start(store, project(store, repo), request, wake);
}

export async function handleTaskRequest(store: Store, repo: Repo, http: Request, segments: string[], wake?: () => void) {
  const [, , , , id, action] = segments;
  let record: TaskRequestRecord;
  if (http.method === 'GET' && id && segments.length === 5) record = readRequest(store, repo, id);
  else if (http.method === 'POST' && segments.length === 4) record = submitTaskRequest(store, repo, await body(http), wake);
  else if (http.method === 'POST' && id && action && segments.length === 6) record = resume(store, repo, id, action, await body(http), wake);
  else throw new HttpError(404, 'Unknown task request action');
  const result: Partial<TaskRequestRecord> = { ...record };
  delete result.context;
  delete result.repoPath;
  return json(result, http.method === 'GET' ? 200 : 202);
}
