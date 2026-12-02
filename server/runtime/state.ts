import { join } from 'node:path';
import type { Repo, Run, Store, Ticket } from '../../shared/contracts';
import type { RpcProcess } from '../rpc';
import { redactTranscript } from '../transcript';
import type { RunConversation } from '../transcript';

export interface Result { status: 'complete' | 'blocked'; evidence: string[]; blocker: string | null; details?: Run['blockerDetails'] }
export interface Execution {
  run: Run;
  repo: Repo;
  ticket: Ticket;
  rpc: RpcProcess | null;
  result: Result | null;
  setup: boolean;
  initialized: Promise<void>;
  initializedResolve(): void;
  stopping: Promise<void> | null;
  settling: boolean;
  failed: string | null;
  conversation: RunConversation;
  poll: NodeJS.Timeout | undefined;
  polling: boolean;
  deadline: NodeJS.Timeout | undefined;
  hostWork: Promise<void>;
  abort: AbortController;
  phaseWork: Promise<boolean> | null;
  continuation?: string;
  /** One same-session reminder per attempt when the author settles without backlog_result. */
  reminded?: boolean;
  /** Operator-requested compaction in flight; settlement waits so the brief idle gap is not read as completion. */
  compacting?: boolean;
}

/** State the runtime's jobs share. `wake` is bound to the scheduler once it exists. */
export interface RuntimeState {
  store: Store;
  /** Live executions this process owns, by run id. */
  executions: Map<string, Execution>;
  /** In-flight operator controls, by run id; crash recovery skips these runs. */
  controls: Map<string, Promise<void>>;
  closed: boolean;
  wake(): void;
}

export type Launch = (run: Run, repo: Repo, ticket: Ticket, resume?: boolean, continuing?: Execution) => Promise<void>;

export function key(ticket: Pick<Ticket, 'repoId' | 'id'>) { return `${ticket.repoId}/${ticket.id}`; }
export function privateDir(store: Store, runId: string) { return join(store.dataDir, 'runtime', runId); }
export const redact = redactTranscript;
