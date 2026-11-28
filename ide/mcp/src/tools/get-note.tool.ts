import { type ApiClient } from '../client/api-client.js';
import { type McpTool } from './base.tool.js';
import { McpToolNames } from '../constants/mcp.constants.js';
import type { ApiNoteDetail } from '../types/kote-api.types.js';
import type { GetNoteArgs } from '../types/mcp.types.js';

function formatEvidence(synthesis: ApiNoteDetail['synthesis']) {
  if (synthesis?.status !== 'completed') return null;

  const availableTurns = synthesis.referencedTurns ?? [];
  const availableNumbers = new Set(availableTurns.map((turn) => turn.number));
  const memory = synthesis.memory.map(({ kind, text, status, turnRefs }) => ({
    kind,
    text,
    status,
    turnRefs: [...new Set(turnRefs)].filter((number) => availableNumbers.has(number)),
  }));
  const citedNumbers = new Set(memory.flatMap((item) => item.turnRefs));

  return {
    overview: synthesis.overview,
    memory,
    referencedTurns: availableTurns.filter((turn) => citedNumbers.has(turn.number)),
  };
}

export class GetNoteTool implements McpTool {
  readonly name = McpToolNames.GetNote;
  readonly description = 'Read a Kote note by ID, usually from kote_search_notes. Returns the full Markdown by default. Use the evidence view to read a session synthesis and its linked original transcript excerpts.';

  readonly inputSchema = {
    type: 'object' as const,
    properties: {
      id: {
        type: 'string',
        description: 'The unique note ID',
      },
      view: {
        type: 'string',
        enum: ['full', 'evidence'],
        default: 'full',
        description: 'Use full for the original Markdown, or evidence for the completed session synthesis and its linked original turns.',
      }
    },
    required: ['id']
  };

  async execute(args: GetNoteArgs, apiClient: ApiClient): Promise<unknown> {
    if (args.view !== undefined && args.view !== 'full' && args.view !== 'evidence') {
      throw new Error('view must be "full" or "evidence"');
    }

    const note = await apiClient.getNoteDetail(args.id);
    const metadata = {
      id: note.id,
      title: note.title,
      project: note.project || note.projectSlug || 'inbox',
      path: note.path,
      occurredAt: note.date || note.occurredAt || note.createdAt,
    };

    if (args.view === 'evidence') {
      return { ...metadata, synthesis: formatEvidence(note.synthesis) };
    }

    return {
      ...metadata,
      content: note.markdown,
      summary: note.summary,
    };
  }
}
