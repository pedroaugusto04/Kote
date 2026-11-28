export interface ApiProject {
  projectSlug: string;
  displayName: string;
  workspaceSlug: string;
  enabled: boolean;
  name?: string;
}

export interface ApiNoteSummary {
  id: string;
  title: string;
  snippet: string;
  path: string;
  project?: string;
  projectSlug?: string;
  date?: string;
}

export interface ApiSearchResponse {
  ok: boolean;
  query: string;
  matches?: ApiNoteSummary[];
  answer?: {
    answer: string;
    bullets: string[];
  };
}

export interface ApiNoteDetail {
  id: string;
  title: string;
  markdown: string;
  summary?: string;
  path: string;
  project?: string;
  projectSlug?: string;
  workspaceId: string;
  date?: string;
  occurredAt?: string;
  createdAt?: string;
  synthesis?: {
    status: string;
    overview: string;
    memory: Array<{ kind: string; text: string; status: string; turnRefs?: number[] }>;
    referencedTurns?: Array<{ number: number; text: string }>;
  } | null;
}

export interface ApiCreateNoteResponse {
  noteId: string;
  ok: true;
}
