import { test } from 'node:test';
import assert from 'node:assert/strict';

import { GetNoteTool } from '../dist/tools/get-note.tool.js';

const note = {
  id: 'note-1',
  title: 'Storage decision',
  project: 'payments',
  path: 'sessions/storage.md',
  date: '2026-11-20T10:00:00.000Z',
  markdown: 'Full original transcript',
  summary: 'Storage options',
};

test('get note uses the note detail API fields and returns full Markdown by default', async () => {
  const tool = new GetNoteTool();
  const result = await tool.execute({ id: note.id }, {
    getNoteDetail: async (id) => {
      assert.equal(id, note.id);
      return note;
    },
  });

  assert.deepEqual(result, {
    id: note.id,
    title: note.title,
    project: note.project,
    path: note.path,
    occurredAt: note.date,
    content: note.markdown,
    summary: note.summary,
  });
});

test('evidence view returns the synthesis and only turns linked to its items', async () => {
  const tool = new GetNoteTool();
  const item = { kind: 'decision', text: 'Use Postgres.', status: 'current', turnRefs: [2, 2, 99] };
  const originalTurn = { number: 2, text: 'We chose Postgres.' };
  const result = await tool.execute({ id: note.id, view: 'evidence' }, {
    getNoteDetail: async () => ({
      ...note,
      synthesis: {
        status: 'completed',
        overview: 'The team chose the database.',
        memory: [item, { kind: 'fact', text: 'The service handles payments.', status: 'unknown' }],
        referencedTurns: [originalTurn, { number: 3, text: 'Unrelated turn' }],
      },
    }),
  });

  assert.deepEqual(result.synthesis, {
    overview: 'The team chose the database.',
    memory: [
      { ...item, turnRefs: [2] },
      { kind: 'fact', text: 'The service handles payments.', status: 'unknown', turnRefs: [] },
    ],
    referencedTurns: [originalTurn],
  });
  assert.equal('content' in result, false);
});

test('evidence view omits unfinished syntheses', async () => {
  const tool = new GetNoteTool();
  const result = await tool.execute({ id: note.id, view: 'evidence' }, {
    getNoteDetail: async () => ({ ...note, synthesis: { status: 'pending' } }),
  });

  assert.equal(result.synthesis, null);
  assert.equal('content' in result, false);
});
