import test from 'node:test';
import assert from 'node:assert/strict';

import { createTestFindRelatedNotesByFileUseCase } from '../../helpers/factories.mjs';
import {
  filePathToQuery,
  isGenericFile
} from '../../../dist/application/utils/query/file-query.utils.js';

test('filePathToQuery normalizes files correctly', () => {
  assert.equal(filePathToQuery('src/auth/auth.service.ts'), 'auth service');
  assert.equal(filePathToQuery('PaymentController.ts'), 'payment controller');
  assert.equal(filePathToQuery('some-helper-utils.js'), 'some helper utils');
  assert.equal(filePathToQuery('index.ts'), 'index');
});

test('isGenericFile detects generic file names', () => {
  assert.equal(isGenericFile('src/index.ts'), true);
  assert.equal(isGenericFile('utils.js'), true);
  assert.equal(isGenericFile('ui.tsx'), true); // length <= 2
  assert.equal(isGenericFile('payment.service.ts'), false);
});

test('FindRelatedNotesByFileUseCase skips generic files', async () => {
  const useCase = createTestFindRelatedNotesByFileUseCase();
  const result = await useCase.execute({ userId: 'user-1', filePath: 'src/index.ts' });
  assert.deepEqual(result, []);
});

test('FindRelatedNotesByFileUseCase returns related notes sorted by score with RRF and excludes noted SQL ids', async () => {
  const logger = { info: () => {}, warn: () => {} };
  
  const mockContentRepository = {
    getNotesByIds: async (userId, ids) => {
      return ids.map((id) => ({
        id,
        title: `Title for ${id}`,
        workspaceSlug: 'ws',
        projectSlug: 'ps',
        path: `${id}.md`,
        occurredAt: new Date().toISOString(),
        status: 'active',
        tags: [],
        categories: [],
        sourceChannel: '',
        source: '',
        summary: `Summary for ${id}`,
        markdownStorageKey: '',
        metadata: {},
        isPinned: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }));
    }
  };

  const mockContentQueryRepository = {
    list: async (userId, filters) => {
      // FTS search list
      return [
        { id: 'note-A', title: 'Note A', ftsRank: 0.9, occurredAt: new Date().toISOString(), status: 'active', tags: [], categories: [], summary: '' },
        { id: 'note-B', title: 'Note B', ftsRank: 0.8, occurredAt: new Date().toISOString(), status: 'active', tags: [], categories: [], summary: '' },
        { id: 'note-C', title: 'Note C', ftsRank: 0.7, occurredAt: new Date().toISOString(), status: 'active', tags: [], categories: [], summary: '' },
        { id: 'note-D', title: 'Note D', ftsRank: 0.6, occurredAt: new Date().toISOString(), status: 'active', tags: [], categories: [], summary: '' },
      ];
    },
  };

  const mockNoteEmbeddingRepository = {
    findSimilar: async (userId, embedding, options) => {
      vectorSearchOptions.push(options);
      return [
        { noteId: 'note-B', similarity: 0.95 },
        { noteId: 'note-C', similarity: 0.85 },
        { noteId: 'note-D', similarity: 0.75 },
      ];
    },
  };

  const mockEmbeddingQueue = {
    publishQueryEmbedding: async () => {
      return { embeddings: [[0.1, 0.2, 0.3]], model: 'worker-embedding-model' };
    },
  };

  const vectorSearchOptions = [];
  const ftsFilters = [];
  mockContentQueryRepository.list = async (userId, filters) => {
    ftsFilters.push(filters);
    return [
      { id: 'note-A', title: 'Note A', ftsRank: 0.9, occurredAt: new Date().toISOString(), status: 'active', tags: [], categories: [], summary: '' },
      { id: 'note-B', title: 'Note B', ftsRank: 0.8, occurredAt: new Date().toISOString(), status: 'active', tags: [], categories: [], summary: '' },
      { id: 'note-C', title: 'Note C', ftsRank: 0.7, occurredAt: new Date().toISOString(), status: 'active', tags: [], categories: [], summary: '' },
      { id: 'note-D', title: 'Note D', ftsRank: 0.6, occurredAt: new Date().toISOString(), status: 'active', tags: [], categories: [], summary: '' },
    ];
  };

  const mockRuntimeEnv = {
    read: () => ({
      embeddingAiProvider: 'ollama',
      embeddingAiBaseUrl: 'http://ollama',
      embeddingAiModel: 'nomic',
      embeddingAiApiKey: 'key',
      codeLensSearchMinSimilarity: 0.30,
      codeLensSearchCandidateLimit: 20,
      codeLensSearchVectorWeight: 0.4,
      codeLensSearchKeywordWeight: 0.6,
      codeLensSearchRrfK: 20,
      codeLensSearchResultLimit: 3,
      codeLensSnippetSearchMinSimilarity: 0.44,
      codeLensSnippetSearchCandidateLimit: 11,
      codeLensSnippetSearchVectorWeight: 0.7,
      codeLensSnippetSearchKeywordWeight: 0.3,
      codeLensSnippetSearchRrfK: 17,
      codeLensSnippetSearchResultLimit: 2,
    }),
  };

  const useCase = createTestFindRelatedNotesByFileUseCase({
    contentRepository: mockContentRepository,
    contentQueryRepository: mockContentQueryRepository,
    noteEmbeddingRepository: mockNoteEmbeddingRepository,
    runtimeEnv: mockRuntimeEnv,
    embeddingQueue: mockEmbeddingQueue,
  });

  // Exclude note-B (simulates note already found in direct notes query)
  const result = await useCase.execute({ userId: 'user-1', filePath: 'auth.service.ts', excludeIds: ['note-B'] });

  // Assertions: Limit is 3, note-B is excluded, so C, D and A remain.
  // C and D rank above A because they have both vector and keyword evidence.
  assert.equal(result.length, 3);
  assert.equal(result[0].id, 'note-C');
  assert.equal(result[1].id, 'note-D');
  assert.equal(result[2].id, 'note-A');
  assert.equal(result[0].semanticSimilarity, 0.85);
  assert.equal(result[1].semanticSimilarity, 0.75);
  assert.equal(result[2].semanticSimilarity, undefined);

  const snippetResult = await useCase.execute({
    userId: 'user-1',
    filePath: 'auth.service.ts',
    excludeIds: [],
    customQuery: 'selectedSnippetIdentifier()',
    requestedLimit: 1,
    searchProfile: 'snippet',
  });

  assert.equal(snippetResult.length, 1);
  assert.equal(snippetResult[0].lineageCategory, 'cross-file-related');
  const snippetSearch = vectorSearchOptions.at(-1);
  assert.equal(snippetSearch.limit, 44);
  assert.equal(snippetSearch.minSimilarity, 0.44);
  assert.equal(snippetSearch.representation, 'raw');
  assert.equal(ftsFilters.at(-1).query, 'selectedsnippetidentifier');
  assert.equal(ftsFilters.at(-1).ftsLimit, 11);
});

test('FindRelatedNotesByFileUseCase keeps vector-only notes in the result set', async () => {
  const now = new Date().toISOString();
  const noteRecord = {
    id: 'semantic-only',
    title: 'Retry orchestration decision',
    workspaceSlug: 'default',
    projectSlug: 'kote',
    path: 'notes/retry.md',
    occurredAt: now,
    status: 'active',
    tags: [],
    categories: [],
    sourceChannel: 'ai-chat',
    source: 'codex',
    summary: 'Explains why invoice retries use an idempotency guard.',
    markdownStorageKey: '',
    metadata: {},
    isPinned: false,
    createdAt: now,
    updatedAt: now,
  };
  const vectorOptions = [];
  const useCase = createTestFindRelatedNotesByFileUseCase({
    contentRepository: {
      getNotesByIds: async (_userId, ids) => ids.includes(noteRecord.id) ? [noteRecord] : [],
    },
    contentQueryRepository: { list: async () => [] },
    noteEmbeddingRepository: {
      findSimilar: async (_userId, _embedding, options) => {
        vectorOptions.push(options);
        return [
          { noteId: noteRecord.id, similarity: 0.82, chunkIndex: 0 },
          { noteId: noteRecord.id, similarity: 0.79, chunkIndex: 1 },
        ];
      },
    },
    runtimeEnv: {
      read: () => ({
        embeddingAiProvider: 'openai',
        embeddingAiModel: 'text-embedding-3-small',
        embeddingAiApiKey: 'secret',
        codeLensSnippetSearchMinSimilarity: 0.3,
        codeLensSnippetSearchCandidateLimit: 10,
        codeLensSnippetSearchVectorWeight: 0.7,
        codeLensSnippetSearchKeywordWeight: 0.3,
        codeLensSnippetSearchRrfK: 20,
        codeLensSnippetSearchResultLimit: 10,
      }),
    },
    embeddingQueue: { publishQueryEmbedding: async () => ({ embeddings: [[0.1, 0.2]], model: 'worker-embedding-model' }) },
  });

  const result = await useCase.execute({
    userId: 'user-1',
    filePath: 'src/billing/retry.ts',
    excludeIds: [],
    customQuery: 'reconcileInvoiceWithIdempotencyGuard()',
    requestedLimit: 10,
    searchProfile: 'snippet',
  });

  assert.equal(result.length, 1);
  assert.equal(result[0].id, 'semantic-only');
  assert.equal(result[0].semanticSimilarity, 0.82);
  assert.equal(result[0].lineageCategory, 'cross-file-related');
  assert.equal(vectorOptions[0].limit, 40);
  assert.equal(vectorOptions[0].minSimilarity, 0.3);
  assert.equal(vectorOptions[0].representation, 'raw');
});

test('snippet profile removes candidates below the backend lineage threshold', async () => {
  const now = new Date().toISOString();
  const useCase = createTestFindRelatedNotesByFileUseCase({
    contentRepository: {
      getNotesByIds: async (_userId, ids) => ids.map((id) => ({
        id,
        title: id,
        path: `${id}.md`,
        categories: [],
        tags: [],
        status: 'active',
        summary: id,
        source: 'codex',
        sourceChannel: 'ai-chat',
        metadata: {},
        occurredAt: now,
        createdAt: now,
        updatedAt: now,
      })),
    },
    contentQueryRepository: { list: async () => [] },
    noteEmbeddingRepository: { findSimilar: async () => [{ noteId: 'below-threshold', similarity: 0.47 }] },
    runtimeEnv: {
      read: () => ({
        embeddingAiProvider: 'openai',
        embeddingAiModel: 'embedding-model',
        embeddingAiApiKey: 'secret',
        codeLensSnippetSearchMinSimilarity: 0.3,
        codeLensSnippetSearchCandidateLimit: 10,
        codeLensSnippetSearchVectorWeight: 0.7,
        codeLensSnippetSearchKeywordWeight: 0.3,
        codeLensSnippetSearchRrfK: 20,
        codeLensSnippetSearchResultLimit: 10,
      }),
    },
    embeddingQueue: { publishQueryEmbedding: async () => ({ embeddings: [[0.1, 0.2]], model: 'worker-embedding-model' }) },
  });

  const result = await useCase.execute({
    userId: 'user-1',
    filePath: 'src/billing/retry.ts',
    excludeIds: [],
    customQuery: 'retryInvoice()',
    requestedLimit: 10,
    searchProfile: 'snippet',
  });

  assert.deepEqual(result, []);
});
