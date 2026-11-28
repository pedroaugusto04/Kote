import type { CategoryRecord } from './category';
import type { NoteStatus } from './note-status';
import type { LinkedCommitSummary } from './project-commits';

export const NOTE_SYNTHESIS_STATUS = {
  PENDING: 'pending',
  PROCESSING: 'processing',
  COMPLETED: 'completed',
  FAILED: 'failed',
  SKIPPED: 'skipped',
} as const;

export type NoteSynthesisStatus = typeof NOTE_SYNTHESIS_STATUS[keyof typeof NOTE_SYNTHESIS_STATUS];

export type NoteSummary = {
  id: string;
  path: string;
  categories: CategoryRecord[];
  type: string;
  title: string;
  project: string;
  workspace: string;
  folderId: string | null;
  tags: string[];
  date: string;
  status: NoteStatus;
  summary: string;
  source: string;
  sourceChannel: string;
  attachmentCount: number;
  isOverdue?: boolean;
  isPinned?: boolean;
  linkedCommits?: LinkedCommitSummary[];
  aiUsage?: {
    provider: string;
    model: string;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    reasoningTokens?: number;
    cachedTokens?: number;
    cacheWriteTokens?: number;
    estimatedCostUsd: number;
    rates?: {
      inputPerMillion: number;
      outputPerMillion: number;
    };
    byModel?: Array<{
      model: string;
      provider?: string;
      inputTokens: number;
      outputTokens: number;
      totalTokens: number;
      cachedTokens?: number;
      cacheWriteTokens?: number;
      reasoningTokens?: number;
      estimatedCostUsd: number;
      rates?: {
        inputPerMillion: number;
        outputPerMillion: number;
      };
    }>;
  };
};

export type NoteAttachment = {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
};

export type NoteDetail = NoteSummary & {
  synthesis?: {
    status: NoteSynthesisStatus;
    mode: string;
    overview: string;
    memory: Array<{ kind: string; text: string; status: string; turnRefs: number[] }>;
    referencedTurns?: Array<{ number: number; text: string }>;
    availableAt?: string | null;
    generatedAt: string | null;
    sourceHash: string;
  } | null;
  markdown: string;
  links: string[];
  origin: string;
  attachments: NoteAttachment[];
  editor: {
    canDelete: boolean;
    rawText: string;
    reminderAt: string;
  } | null;
  navigation: {
    previous: { id: string; title: string } | null;
    next: { id: string; title: string } | null;
  };
};

export type PendingAttachment = {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  dataBase64: string;
};
