import type { Mode } from './contracts';

export interface TaskRequest {
  id: string;
  repoId: string;
  key: string;
  prompt: string;
  intent: 'delegate' | 'prepare';
  mode: Mode;
  modeVersion: number;
  createdAt: number;
  state: 'preparing' | 'clarification' | 'publishing' | 'published' | 'failed';
  attempt: number;
  questions: string[];
  replies: { questions: string[]; answer: string }[];
  publicationId?: string;
  tickets: string[];
  tokens?: number;
  error?: string;
  needsDiscussion?: boolean;
  chatWorkspaceId?: string;
}

export interface TaskRequestRecord extends TaskRequest {
  repoPath: string;
  context?: { message: string; images: { type: 'image'; mimeType: string; data: string }[] };
}
