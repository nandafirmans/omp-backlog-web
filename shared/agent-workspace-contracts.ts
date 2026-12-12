import type { DraftIntent, DraftMessage, DraftSnapshot, ExtractionStrategy } from './drafting-contracts';
import type { ResearchReference, ResearchResult } from './agent-research-contracts';
import type { Mode } from './contracts';

export interface TaskProposal {
  key: string;
  title: string;
  description: string;
  acceptanceCriteria: string[];
  verification: string[];
  dependsOn: string[];
  sourceReferences: string[];
}
export interface TaskExtraction {
  strategy: ExtractionStrategy;
  sourceWorkspaceId: string;
  sourcePlanRevisionId: string | null;
  rationale: string;
  proposals: TaskProposal[];
  openQuestions: string[];
}
export interface ProposalSet {
  id: string;
  strategy: ExtractionStrategy;
  sourceWorkspaceId: string;
  sourcePlanRevisionId: string | null;
  createdAt: number;
  validationStatus: 'valid';
  payload: TaskExtraction;
  researchReferences: ResearchReference[];
}
export interface BatchReview { id: string; version: number; proposalSetId: string; proposals: TaskProposal[]; selectedKeys: string[]; updatedAt: number }
type BatchOrigin = {
  request?: never;
  workspaceId: string; reviewId: string; reviewVersion: number; proposalSetId?: string;
  workspaceVersion: number; sourcePlanRevisionId: string | null; acknowledgeStalePlan: boolean;
} | {
  request: { id: string; intent: 'delegate' | 'prepare'; mode: Mode; modeVersion: number; attempt: number };
  workspaceId?: never; reviewId?: never; reviewVersion?: never; proposalSetId?: never;
  workspaceVersion?: never; sourcePlanRevisionId?: never; acknowledgeStalePlan?: never;
};
export type BatchOperation = BatchOrigin & {
  id: string; repoId: string; repoPath: string; mode: Mode; expires: number;
  creationHold?: boolean;
  released?: boolean;
  response?: { index: number; modeVersion?: number };
  state: 'prepared' | 'publishing' | 'complete' | 'blocked';
  phase?: 'staging' | 'publishing' | 'reconciling';
  error?: string;
  invalidated?: boolean; compacted?: boolean;
  rootIdentity?: { dev: number; ino: number; birthtimeMs: number };
  payloadHash: string; externalRevisions: Record<string, string>;
  tickets: { key: string; id: string; markdown: string; dependencies: string[]; files?: { name: string; hash: string }[]; revision?: string; stage?: string; dev?: number; ino?: number; birthtimeMs?: number }[];
};
export interface WorkspaceTurnReceipt {
  key: string;
  hash: string;
  contextHash: string;
  contextVersion: number;
  acceptedAt: number;
  intent: DraftIntent;
  strategy?: ExtractionStrategy;
  sourceWorkspaceId: string;
  sourcePlanRevisionId: string | null;
  model: DraftSnapshot['model'];
  thinking: string;
  researchReferenceIds: string[];
  userMessageIndex: number;
  assistantMessageIndex: number;
  status: 'accepted' | 'complete' | 'failed';
  proposalSetId?: string;
  error?: string;
  sourceContext?: { plan: PlanRevision | null; research: ResearchResult[]; preparedMessage: string; preparedImages: { type: 'image'; mimeType: string; data: string }[]; uploads: { name: string; hash: string }[]; exploration?: string[] };
  legacyContextUnavailable?: true;
}

export interface PlanRevision {
  id: string;
  revisionHash: string;
  markdown: string;
  createdAt: number;
  approvedAt?: number;
}
export interface ResponseOperation {
  responseIndex: number;
  state: 'generating' | 'publishing' | 'complete' | 'clarification' | 'interrupted' | 'blocked';
  error?: string;
  questions?: string[];
  publicationId?: string;
  sourceHash?: string;
  delegateModeVersion?: number;
  released?: boolean;
  generation?: { model: { provider: string; id: string }; thinking: string };
  tickets: { key: string; id: string; title?: string }[];
}
export interface ResponseGenerationModels {
  models: DraftSnapshot['models'];
  model: string;
  thinkingLevels: string[];
  saved: { model: DraftSnapshot['model']; thinking: string };
  requiresImages: boolean;
}
export interface AgentWorkspace {
  id: string;
  repoId: string;
  title: string;
  createdAt: number;
  titleSource?: 'automatic' | 'manual';
  updatedAt: number;
  archived: boolean;
  version: number;
  prompt: string;
  ticketMarkdown: string;
  currentPlanRevisionId: string | null;
  planRevisions: PlanRevision[];
  messages: DraftMessage[];
  model: { provider: string; id: string } | null;
  thinking: string;
  proposalSets: ProposalSet[];
  researchReferences: ResearchReference[];
  batchReview?: BatchReview | null;
  extraction: { key: string; status: 'pending' | 'valid' | 'failed'; error?: string; proposalSetId?: string } | null;
}
export type AgentWorkspaceSummary = Pick<AgentWorkspace, 'id' | 'repoId' | 'title' | 'createdAt' | 'updatedAt' | 'archived' | 'version'>;
export interface AgentWorkspaceSnapshot { workspace: AgentWorkspace; draft: DraftSnapshot | null; eligibleResponseIndices?: number[]; responseOperations?: ResponseOperation[]; batchOperations?: { confirmation: string; publicationId: string; workspaceId: string; reviewId: string; reviewVersion: number; proposalSetId: string | null; sourcePlanRevisionId: string | null; state: BatchOperation['state']; mode: Mode; released?: boolean; expires: number; error?: string; tickets: Pick<BatchOperation['tickets'][number], 'key' | 'id' | 'markdown' | 'dependencies' | 'revision'>[] }[] }
export interface AgentWorkspaceRecord extends AgentWorkspace {
  repoPath: string;
  acceptedTurns: WorkspaceTurnReceipt[];
  researchResults: ResearchResult[];
  responseOperations?: ResponseOperation[];
  rejectedTurns: string[];
}
