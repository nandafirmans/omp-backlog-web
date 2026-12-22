// Endpoints that several screens share. Single-screen endpoints stay with their screen.
import type { Run, Ticket } from '../../shared/contracts';
import { hasStatus } from '../../shared/errors';
import { jsonRequest, type RequestApi } from './http';

const encode = encodeURIComponent;
const ticketPath = (repoId: string, id?: string) => `/api/repos/${encode(repoId)}/tickets${id === undefined ? '' : `/${encode(id)}`}`;
const ticketControlPath = (repoId: string, id: string) => `/api/tickets/${encode(repoId)}/${encode(id)}`;
const runPath = (id: string) => `/api/runs/${encode(id)}`;

export interface ExecutionModels { models: { provider: string; id: string; name: string }[]; model: string; thinkingLevels: string[] }

export const ticketsApi = {
  list: (api: RequestApi, repoId: string) => api<Ticket[]>(ticketPath(repoId)),
  /** Includes removed tickets; a missing ticket throws with status 404. */
  get: (api: RequestApi, repoId: string, id: string) => api<Ticket>(ticketPath(repoId, id)),
  /** Like `get`, but a missing ticket resolves to undefined. */
  find: (api: RequestApi, repoId: string, id: string) => api<Ticket>(ticketPath(repoId, id)).catch((cause: unknown) => { if (hasStatus(cause, 404)) return undefined; throw cause; }),
  create: (api: RequestApi, repoId: string, markdown: string) => api<Ticket>(ticketPath(repoId), jsonRequest('POST', { markdown })),
  update: (api: RequestApi, repoId: string, id: string, body: { markdown: string; revision: string }) => api<Ticket>(ticketPath(repoId, id), jsonRequest('PUT', body)),
  attach: (api: RequestApi, repoId: string, id: string, files: FormData) => api<Ticket>(`${ticketPath(repoId, id)}/attachments`, { method: 'POST', body: files }),
  remove: (api: RequestApi, repoId: string, id: string, ids: string[]) => api(ticketPath(repoId, id), jsonRequest('DELETE', { ids })),
  /** Board action (approve, retry, recover, done, changes, unapprove, reorder) on the current revision. */
  action: (api: RequestApi, repoId: string, id: string, body: { action: string; revision: string } & Record<string, unknown>) => api<Ticket>(`${ticketControlPath(repoId, id)}/action`, jsonRequest('POST', body)),
  setExecution: (api: RequestApi, repoId: string, id: string, body: { revision: string; version: string | null; execution: unknown }) => api<Ticket>(`${ticketControlPath(repoId, id)}/execution`, jsonRequest('PATCH', body)),
};

export const runsApi = {
  get: (api: RequestApi, id: string) => api<Run>(runPath(id)),
  control: (api: RequestApi, id: string, action: 'cancel' | 'pause' | 'compact' | 'resume') => api(`${runPath(id)}/control`, jsonRequest('POST', { action })),
  answer: (api: RequestApi, id: string, body: { id: string } & Record<string, unknown>) => api(`${runPath(id)}/answer`, jsonRequest('POST', body)),
  saveRecovery: (api: RequestApi, id: string, body: { revision: string; noteId: string | null; instructions: string }) => api<Run>(`${runPath(id)}/recovery`, jsonRequest('POST', body)),
};

/** Confirms Claude Code is installed and signed in on the server; makes no model request. */
export const checkClaudeCode = (api: RequestApi, executable: string) => api<{ version: string }>('/api/settings/claude', jsonRequest('POST', { executable }));
export const executionModels = (api: RequestApi, executable: string, model: string) => api<ExecutionModels>('/api/settings/models', jsonRequest('POST', { executable, model }));

export const reconcileWorkspace = (api: RequestApi, repoId: string, handoffId: string) => api(`/api/repos/${encode(repoId)}/reconcile-workspace`, jsonRequest('POST', { handoffId }));
