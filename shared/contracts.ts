import type { AgentWorkspaceRecord } from './agent-workspace-contracts';
import type { BatchOperation } from './agent-workspace-contracts';
import type { DialogForm } from './form-dialog';
import type { TaskRequest, TaskRequestRecord } from './task-request';

export type Mode = 'paused' | 'approved' | 'automatic';
export type EngineeringMode = 'standard' | 'pstack';
/** A run's engineering mode; runs recorded before modes existed all ran pstack. */
export const runEngineeringMode = (configuration?: { engineeringMode?: EngineeringMode }): EngineeringMode => configuration?.engineeringMode ?? 'pstack';
export type Status = 'draft' | 'ready' | 'running' | 'stopping' | 'paused' | 'blocked' | 'failed' | 'interrupted' | 'needs_review' | 'done';
/** Statuses whose run still owns its workspace and a scheduler slot. */
export const CLAIMED_STATUSES: readonly Status[] = ['running', 'stopping', 'paused'];
export const isClaimed = (status: Status) => CLAIMED_STATUSES.includes(status);
export interface VerificationRecipe { argv: string[]; files: string[]; timeoutSeconds: number }
/** A package script the owner may pick as the check command; never applied without explicit selection. */
export interface CheckSuggestion { name: string; script: string; argv: string[]; files: string[] }
/** Result of an owner-requested trial of a check command; it grants nothing and is not acceptance evidence. */
export interface CheckTrial { exitCode: number | null; timedOut: boolean; error?: string; output: string; truncated: boolean; durationMs: number }
export type CompletionPolicy = { mode: 'human'; revision: string; updated: number } | { mode: 'autonomous'; revision: string; updated: number; verification: VerificationRecipe; recipeHash: string; reviewerModel: string; maxCorrections: number; maxRecoveries: number };
export interface Candidate { head: string; ref: string; tree: string; indexHash: string; stagedHash?: string; fingerprint: string; files: string[]; captured: number }
export interface HostVerification { id: string; source: 'host_execution'; candidateTree: string; recipeHash: string; argv: string[]; started: number; finished: number; exitCode: number | null; outcome: 'passed' | 'failed' | 'blocked'; output: string; outputHash?: string; outputTruncated?: boolean; environment?: { platform: string; arch: string; runtime: string } }
export interface IndependentReview { sessionId: string; model: string; candidateTree: string; verdict: 'pass' | 'changes_required' | 'inconclusive'; findings: string[]; criteria: { criterion: string; evidence: string }[]; recorded: number }
export interface Publication { operationId: string; state: 'prepared' | 'published' | 'complete'; commit: string | null; parent: string; tree: string; ref: string; recorded: number; noChanges: boolean }
export interface RecoveryHistory {
  id: string; runId: string; ticketId: string; revision: string; engineeringMode: EngineeringMode;
  source: 'author_blocked' | 'incomplete_verification' | 'host_verification' | 'reviewer' | 'rpc_read';
  category: 'engineering_failure' | 'incomplete_verification' | 'review_changes' | 'transient_read' | 'unsafe_or_unknown' | 'credentials' | 'permissions' | 'requirements' | 'installation' | 'unsafe_operation' | 'infrastructure' | 'budget_exhausted' | 'no_progress' | 'retry_exhausted' | 'unknown';
  state: 'observed' | 'authorized' | 'dispatched' | 'paused' | 'recovered' | 'still_blocked' | 'needs_assistance';
  fingerprint: string; diagnosticFingerprint: string; diagnostic: string; candidateTree?: string;
  allowance: 'recoveries' | 'corrections' | 'read_retry'; ordinal: number; strategy: string; instructions: string;
  recorded: number; started?: number; finished?: number; tokensBefore: number; tokensAfter?: number;
  originalEvidence: string[]; originalVerification: VerificationReceipt[]; originalBlocker: string | null; originalDetails?: BlockerDetails;
  hostVerificationId?: string; reviewSessionId?: string; continuation?: string; workPerformed?: string; verificationIds?: string[]; reviewSessionIds?: string[];
}
export interface Lifecycle { policy: Extract<CompletionPolicy, { mode: 'autonomous' }>; phase: 'implementing' | 'verifying' | 'reviewing' | 'correcting' | 'recovering' | 'publishing' | 'complete' | 'assistance'; baseline: Candidate; candidate?: Candidate; previousCandidate?: Candidate; leftover?: Candidate; recipeHash: string; corrections: number; recoveries: number; authorSessionId?: string; authorSessionFile?: string; authorFiles?: string[]; authorTokens: number; reviewerTokens?: number; reviewerModel?: string; verification: HostVerification[]; reviews: IndependentReview[]; recoveryHistory?: RecoveryHistory[]; continuation?: string; verificationFloor?: number; reviewFloor?: number; publication?: Publication; exception?: string }
export interface Repo { id: string; name: string; path: string; git: boolean; mode: Mode; modeVersion?: number; lastStarted: number; completion?: CompletionPolicy; handoff?: { id: string; runId: string | null; detected: number; files: string[]; reason: string; continueTicketId?: string } }
export interface WorkspaceIdentity { root: string; rootDev: string; rootIno: string; commonDir?: string; commonDev?: string; commonIno?: string }
export interface Attachment { name: string; size: number; hash: string }
export interface WorkspaceReview { id: string; head: string | null; files: { path: string; status: string; before?: string; after?: string; mode?: string; diff?: string; blocked?: string }[] }
export interface ExecutionOverrides { engineeringMode?: EngineeringMode; model?: string; thinking?: string; tokenBudget?: number | null }
export interface RunConfiguration { engineeringMode?: EngineeringMode; model: string; thinking: string; tokenBudget: number | null; timeLimitMinutes: number }
export interface Ticket { id: string; repoId: string; title: string; markdown: string; revision: string; approvedRevision: string | null; status: Status; dependencies: string[]; criteria: string[]; attachments: Attachment[]; error: string | null; order: number; removed: boolean; runId: string | null; execution?: ExecutionOverrides; executionVersion?: string; creationHold?: boolean }
export interface Dialog { id: string; method: string; title?: string; message?: string; options?: unknown[]; form?: DialogForm; [key: string]: unknown }
export interface ProofArtifact { id: string; name: string; size: number; sha256: string }
export interface VerificationReceipt { id: string; runId: string; revision: string; criterion: string; feature: string; entryPoint: string; method: string; outcome: 'passed' | 'failed' | 'blocked' | 'not_run'; details: string; recipe: string; source: 'agent_report'; recorded: number; artifact?: ProofArtifact }
export interface TranscriptEntry { id: string; kind: 'agent' | 'tool' | 'system' | 'user'; text: string; toolName?: string; input?: string; output?: string; diff?: string; state?: 'running' | 'complete' | 'error' }
export interface BlockerDetails { prerequisite: string; unblock: string; attempted?: string; permission?: string; verification?: string; suggestedPrompt: string }
export interface RecoveryNote { id: string; revision: string; instructions: string; recorded: number; reviewed?: number }
export interface RecoveryContext { sourceRunId: string; sourceRevision: string; note: RecoveryNote; blocker: string | null; details?: BlockerDetails; evidence: string[]; changedFiles: string; playbookReads?: string[] }
export interface Run { id: string; repoId: string; workspace?: WorkspaceIdentity; ticketId: string; revision: string; status: Status; started: number; finished: number | null; pid: number | null; sessionId: string | null; sessionFile: string | null; snapshot: string; transcript: string; conversation?: TranscriptEntry[]; evidence: string[]; blocker: string | null; blockerDetails?: BlockerDetails; recoveryNote?: RecoveryNote; recoveryContext?: RecoveryContext; configuration?: RunConfiguration; changedFiles: string; dialog: Dialog | null; error: string | null; verification?: VerificationReceipt[]; reviewFeedback?: { message: string; recorded: number }; lifecycle?: Lifecycle; progress?: { phase: string; latestAction: string; tokenBudget: number | null; deadline: number; model?: string; thinking?: string; context?: { tokens: number; window: number; sampled: number; basis: string }; compaction?: { enabled?: boolean; active: boolean; sampled: number; lastEvent?: string; lastCompletedAt?: number }; tokens?: { total: number; sampled: number; basis: string; cacheRead?: number } } }
export const THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export interface Settings { executable: string; chatEngine?: 'omp' | 'claude'; claudeExecutable?: string; engineeringMode?: EngineeringMode; model: string; thinking?: string; roots: string[]; timeLimitMinutes: number; tokenBudget: number | null; maxConcurrentTickets: number; paused: boolean }
/** A run without its output fields, which grow with every agent message. Read the full run from /api/runs/:id. */
export type RunSummary = Omit<Run, 'transcript' | 'conversation'>;
export interface Snapshot { repos: Repo[]; tickets: Ticket[]; runs: RunSummary[]; settings: Settings; taskRequests?: TaskRequest[] }
export interface Store {
  list<K extends keyof Entities>(kind: K): Entities[K][];
  get<K extends keyof Entities>(kind: K, id: string): Entities[K] | undefined;
  save<K extends keyof Entities>(kind: K, value: Entities[K]): void;
  transaction<T>(fn: () => T): T;
  settings(): Settings;
  setSettings(value: Settings): void;
  notify(): void;
  dataDir: string;
}
export interface Entities { repos: Repo; tickets: Ticket; runs: Run; agentWorkspaces: AgentWorkspaceRecord; batchOperations: BatchOperation; taskRequests: TaskRequestRecord }
export interface Runtime {
  wake(): void;
  reconcile(): Promise<void>;
  control(runId: string, action: 'pause' | 'resume' | 'cancel' | 'compact'): Promise<void>;
  answer(runId: string, response: Record<string, unknown>): Promise<void>;
  close(): Promise<void>;
}
