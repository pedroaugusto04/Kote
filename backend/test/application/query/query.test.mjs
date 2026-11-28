import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import { QueryKnowledgeUseCase } from '../../../dist/application/use-cases/index.js';
import { VectorChunkSearchService } from '../../../dist/application/services/query/vector-chunk-search.service.js';
import { PostgresNoteEmbeddingRepository } from '../../../dist/infrastructure/repositories/note-embedding.repository.js';
import { createPostgresTestRepositories } from '../../helpers/postgres-test-repositories.mjs';

async function seedDefaultWorkspace(repositories, userId) {
  const ws = await repositories.contentRepository.upsertWorkspace(userId, {
    workspaceSlug: 'default',
    displayName: 'Default',
    whatsappChatJid: '',
    telegramChatId: '',
    githubRepos: [],
    projectSlugs: ['n8n-automations'],
    createdAt: '2026-04-27T10:00:00.000Z',
    updatedAt: '2026-04-27T10:00:00.000Z',
  });
  await repositories.contentRepository.upsertProject(userId, {
    projectSlug: 'n8n-automations',
    displayName: 'N8N Automations',
    repositories: [],
    workspaceSlug: 'default',
    defaultTags: [],
    enabled: true,
  });
  return ws;
}

test('vector search only compares chunks compatible with the embedding returned by the worker', async (t) => {
  const repositories = await createPostgresTestRepositories(t);
  const { rows: [capabilities] } = await repositories.database.getPool().query(
    "SELECT to_regclass('kb_note_embeddings') IS NOT NULL AS vector_search",
  );
  if (!capabilities.vector_search) return t.skip('The test database has no pgvector-backed embeddings table');

  const user = await repositories.createTestUser();
  const workspace = await seedDefaultWorkspace(repositories, user.id);
  const note = await repositories.contentRepository.upsertNote(user.id, {
    path: 'search-test.md',
    title: 'Search test',
    projectSlug: 'n8n-automations',
    workspaceSlug: 'default',
    workspaceId: workspace.id,
    status: 'active',
    tags: [],
    occurredAt: '2026-04-27',
    sourceChannel: 'test',
    summary: 'Search test',
    markdown: '# Search test',
  });
  const embeddingRepository = new PostgresNoteEmbeddingRepository(repositories.database);
  await embeddingRepository.upsertChunks(user.id, note.id, [
    { chunkIndex: 0, model: 'legacy-model', embedding: [1, 0] },
    { chunkIndex: 1, model: 'worker-model', embedding: [1, 0, 0] },
    { chunkIndex: 2, model: 'worker-model', embedding: [0.9, 0.1] },
  ].map((chunk) => ({ ...chunk, chunkText: `Chunk ${chunk.chunkIndex}`, representation: 'raw' })));
  const search = new VectorChunkSearchService(
    embeddingRepository,
    { publishQueryEmbedding: async () => ({ embeddings: [[1, 0]], model: 'worker-model' }) },
    { read: () => ({ embeddingAiProvider: 'openai', embeddingAiApiKey: 'test-key', embeddingAiModel: 'api-model' }) },
    { info() {}, warn() {} },
  );

  const results = await search.search({
    userId: user.id,
    workspaceId: workspace.id,
    queryText: 'Search test',
    limit: 3,
    minSimilarity: 0.5,
    representations: ['raw'],
  });

  assert.deepEqual(results.map((result) => result.chunkIndex), [2]);
});

test('query returns ranked matches from the authenticated user repository scope', async (t) => {
  const repositories = await createPostgresTestRepositories(t);
  const user = await repositories.createTestUser();
  const otherUser = await repositories.createTestUser();
  const queryRepository = repositories.contentQueryRepository;
  const ws = await seedDefaultWorkspace(repositories, user.id);
  await seedDefaultWorkspace(repositories, otherUser.id);
  const categories = await repositories.contentRepository.listCategories(user.id, ws.id);
  const noteCategory = categories.find((category) => category.name === 'event') || categories[0];
  const deployNote = await repositories.contentRepository.upsertNote(user.id, {
    path: '20 Inbox/n8n-automations/2026/04/deploy.md',
    type: 'event',
    title: 'Deploy rollout',
    projectSlug: 'n8n-automations',
    workspaceSlug: 'default',
    status: 'active',
    tags: ['deploy', 'webhook'],
    occurredAt: '2026-04-27',
    sourceChannel: 'test',
    summary: 'Precisamos revisar o timeout do webhook e validar o rollout.',
    markdown: '',
    metadata: {},
    origin: 'postgres',
    source: 'test',
    links: [],
    categoryIds: noteCategory ? [noteCategory.id] : [],
  });
  await repositories.contentRepository.setNotePinned(user.id, deployNote.id, true);
  await repositories.contentRepository.upsertNote(user.id, {
    path: '20 Inbox/n8n-automations/2026/04/deploy-resolved.md',
    type: 'event',
    title: 'Deploy rollout resolvido',
    projectSlug: 'n8n-automations',
    workspaceSlug: 'default',
    status: 'resolved',
    tags: ['deploy', 'webhook'],
    occurredAt: '2026-04-27',
    sourceChannel: 'test',
    summary: 'Timeout do webhook resolvido.',
    markdown: '',
    metadata: {},
    origin: 'postgres',
    source: 'test',
    links: [],
  });
  await repositories.contentRepository.upsertNote(otherUser.id, {
    path: '20 Inbox/other/deploy.md',
    type: 'event',
    title: 'Other Deploy',
    projectSlug: 'other',
    workspaceSlug: 'default',
    status: 'active',
    tags: ['deploy'],
    occurredAt: '2026-04-27',
    sourceChannel: 'test',
    summary: 'Should not leak.',
    markdown: '',
    metadata: {},
    origin: 'postgres',
    source: 'test',
    links: [],
  });

  // Mock embedding dependencies (no embeddings configured, should fall back to keyword search)
  const mockEmbeddingGateway = {
    generateEmbeddings: async () => [],
  };
  const mockNoteEmbeddingRepository = {
    findSimilar: async () => [],
    getNotesEmbeddings: async () => [],
  };

  const logger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
  const vectorChunkSearch = new VectorChunkSearchService(
    mockNoteEmbeddingRepository,
    { publishQueryEmbedding: async () => ({ embeddings: [], model: 'worker-embedding-model' }) },
    repositories.runtimeEnvironmentProvider,
    logger,
  );
  const result = await new QueryKnowledgeUseCase(
    queryRepository,
    vectorChunkSearch,
    repositories.runtimeEnvironmentProvider,
    logger,
  ).execute(
    { query: 'timeout webhook deploy', projectId: undefined, limit: 3 },
    user.id,
  );

  assert.equal(result.ok, true);
  assert.equal(result.matches.length, 2);
  assert.deepEqual(result.matches.map((match) => match.title).sort(), ['Deploy rollout', 'Deploy rollout resolvido']);
  assert.equal(result.matches.some((match) => match.title === 'Other Deploy'), false);
  const pinnedMatch = result.matches.find((match) => match.title === 'Deploy rollout');
  assert.equal(pinnedMatch?.isPinned, true);
  assert.equal(pinnedMatch?.folderId, null);
  assert.deepEqual(pinnedMatch?.categories.map((category) => category.id), noteCategory ? [noteCategory.id] : []);
  assert.match(result.answer.answer, /I found 2 relevant note/);
});

test('query filters textual matches by note status', async (t) => {
  const repositories = await createPostgresTestRepositories(t);
  const user = await repositories.createTestUser();
  await seedDefaultWorkspace(repositories, user.id);
  await repositories.contentRepository.upsertNote(user.id, {
    path: '20 Inbox/n8n-automations/2026/04/active.md',
    type: 'event',
    title: 'Webhook ativo',
    projectSlug: 'n8n-automations',
    workspaceSlug: 'default',
    status: 'active',
    tags: ['webhook'],
    occurredAt: '2026-04-27',
    sourceChannel: 'test',
    summary: 'Timeout webhook ativo.',
    markdown: '',
    metadata: {},
    origin: 'postgres',
    source: 'test',
    links: [],
  });
  await repositories.contentRepository.upsertNote(user.id, {
    path: '20 Inbox/n8n-automations/2026/04/resolved.md',
    type: 'event',
    title: 'Webhook resolvido',
    projectSlug: 'n8n-automations',
    workspaceSlug: 'default',
    status: 'resolved',
    tags: ['webhook'],
    occurredAt: '2026-04-27',
    sourceChannel: 'test',
    summary: 'Timeout webhook resolvido.',
    markdown: '',
    metadata: {},
    origin: 'postgres',
    source: 'test',
    links: [],
  });

  const mockEmbeddingGateway = {
    generateEmbeddings: async () => [],
  };
  const mockNoteEmbeddingRepository = {
    findSimilar: async () => [],
    getNotesEmbeddings: async () => [],
  };

  const logger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
  const vectorChunkSearch = new VectorChunkSearchService(
    mockNoteEmbeddingRepository,
    { publishQueryEmbedding: async () => ({ embeddings: [], model: 'worker-embedding-model' }) },
    repositories.runtimeEnvironmentProvider,
    logger,
  );
  const result = await new QueryKnowledgeUseCase(
    repositories.contentQueryRepository,
    vectorChunkSearch,
    repositories.runtimeEnvironmentProvider,
    logger,
  ).execute(
    { query: 'webhook timeout', status: 'resolved', limit: 10 },
    user.id,
  );

  assert.equal(result.ok, true);
  assert.deepEqual(result.matches.map((match) => match.title), ['Webhook resolvido']);
});

test('query handles special query: summarize my recent notes', async (t) => {
  const repositories = await createPostgresTestRepositories(t);
  const user = await repositories.createTestUser();
  await seedDefaultWorkspace(repositories, user.id);

  // Seed notes with different occurredAt dates
  await repositories.contentRepository.upsertNote(user.id, {
    path: '20 Inbox/n8n-automations/2026/04/older.md',
    type: 'event',
    title: 'Older Note',
    projectSlug: 'n8n-automations',
    workspaceSlug: 'default',
    status: 'active',
    tags: [],
    occurredAt: '2026-04-20T10:00:00.000Z',
    sourceChannel: 'test',
    summary: 'Older summary',
    markdown: '',
  });

  await repositories.contentRepository.upsertNote(user.id, {
    path: '20 Inbox/n8n-automations/2026/04/newer.md',
    type: 'event',
    title: 'Newer Note',
    projectSlug: 'n8n-automations',
    workspaceSlug: 'default',
    status: 'active',
    tags: [],
    occurredAt: '2026-04-25T10:00:00.000Z',
    sourceChannel: 'test',
    summary: 'Newer summary',
    markdown: '',
  });

  const mockEmbeddingGateway = {
    generateEmbeddings: async () => [],
  };
  const mockNoteEmbeddingRepository = {
    findSimilar: async () => [],
    getNotesEmbeddings: async () => [],
  };

  const logger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
  const vectorChunkSearch = new VectorChunkSearchService(
    mockNoteEmbeddingRepository,
    { publishQueryEmbedding: async () => ({ embeddings: [], model: 'worker-embedding-model' }) },
    repositories.runtimeEnvironmentProvider,
    logger,
  );
  const result = await new QueryKnowledgeUseCase(
    repositories.contentQueryRepository,
    vectorChunkSearch,
    repositories.runtimeEnvironmentProvider,
    logger,
  ).execute(
    { query: 'Summarize my recent notes', limit: 10 },
    user.id,
  );

  assert.equal(result.ok, true);
  assert.equal(result.matches.length, 2);
  // Should be sorted by date (newest first)
  assert.deepEqual(result.matches.map((m) => m.title), ['Newer Note', 'Older Note']);
});

test('query handles special query: what are my action items?', async (t) => {
  const repositories = await createPostgresTestRepositories(t);
  const user = await repositories.createTestUser();
  await seedDefaultWorkspace(repositories, user.id);

  // Active note with followup tag
  await repositories.contentRepository.upsertNote(user.id, {
    path: '20 Inbox/n8n-automations/2026/04/todo.md',
    type: 'event',
    title: 'Followup task',
    projectSlug: 'n8n-automations',
    workspaceSlug: 'default',
    status: 'active',
    tags: ['followup'],
    occurredAt: '2026-04-25T10:00:00.000Z',
    sourceChannel: 'test',
    summary: 'Do something',
    markdown: '',
  });

  // Active note without action items
  await repositories.contentRepository.upsertNote(user.id, {
    path: '20 Inbox/n8n-automations/2026/04/regular.md',
    type: 'event',
    title: 'Regular Note',
    projectSlug: 'n8n-automations',
    workspaceSlug: 'default',
    status: 'active',
    tags: [],
    occurredAt: '2026-04-25T10:00:00.000Z',
    sourceChannel: 'test',
    summary: 'Just info',
    markdown: '',
  });

  const mockEmbeddingGateway = {
    generateEmbeddings: async () => [],
  };
  const mockNoteEmbeddingRepository = {
    findSimilar: async () => [],
    getNotesEmbeddings: async () => [],
  };

  const logger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
  const vectorChunkSearch = new VectorChunkSearchService(
    mockNoteEmbeddingRepository,
    { publishQueryEmbedding: async () => ({ embeddings: [], model: 'worker-embedding-model' }) },
    repositories.runtimeEnvironmentProvider,
    logger,
  );
  const result = await new QueryKnowledgeUseCase(
    repositories.contentQueryRepository,
    vectorChunkSearch,
    repositories.runtimeEnvironmentProvider,
    logger,
  ).execute(
    { query: 'What are my action items?', limit: 10 },
    user.id,
  );

  assert.equal(result.ok, true);
  assert.equal(result.matches.length, 1);
  assert.equal(result.matches[0].title, 'Followup task');
});

test('query handles special query: review key decisions made', async (t) => {
  const repositories = await createPostgresTestRepositories(t);
  const user = await repositories.createTestUser();
  const ws = await seedDefaultWorkspace(repositories, user.id);

  const categoriesList = await repositories.contentRepository.listCategories(user.id, ws.id);
  let decisionCategory = categoriesList.find((cat) => cat.name === 'decision');
  if (!decisionCategory) {
    decisionCategory = await repositories.contentRepository.createCategory(user.id, ws.id, {
      name: 'decision',
      color: '#4caf50',
      icon: 'gavel',
    });
  }

  // Note with type decision
  await repositories.contentRepository.upsertNote(user.id, {
    path: '20 Inbox/n8n-automations/2026/04/decision.md',
    type: 'decision',
    title: 'Decision Note',
    projectSlug: 'n8n-automations',
    workspaceSlug: 'default',
    status: 'active',
    tags: [],
    occurredAt: '2026-04-25T10:00:00.000Z',
    sourceChannel: 'test',
    summary: 'We decided X',
    markdown: '',
    categoryIds: [decisionCategory.id],
  });

  // Regular note
  await repositories.contentRepository.upsertNote(user.id, {
    path: '20 Inbox/n8n-automations/2026/04/regular.md',
    type: 'event',
    title: 'Regular Note',
    projectSlug: 'n8n-automations',
    workspaceSlug: 'default',
    status: 'active',
    tags: [],
    occurredAt: '2026-04-25T10:00:00.000Z',
    sourceChannel: 'test',
    summary: 'Just info',
    markdown: '',
  });

  const mockEmbeddingGateway = {
    generateEmbeddings: async () => [],
  };
  const mockNoteEmbeddingRepository = {
    findSimilar: async () => [],
    getNotesEmbeddings: async () => [],
  };

  const logger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
  const vectorChunkSearch = new VectorChunkSearchService(
    mockNoteEmbeddingRepository,
    { publishQueryEmbedding: async () => ({ embeddings: [], model: 'worker-embedding-model' }) },
    repositories.runtimeEnvironmentProvider,
    logger,
  );
  const result = await new QueryKnowledgeUseCase(
    repositories.contentQueryRepository,
    vectorChunkSearch,
    repositories.runtimeEnvironmentProvider,
    logger,
  ).execute(
    { query: 'Review key decisions made', limit: 10 },
    user.id,
  );

  assert.equal(result.ok, true);
  assert.equal(result.matches.length, 1);
  assert.equal(result.matches[0].title, 'Decision Note');
});

test('query matches unique terms stored in note markdown body via FTS', async (t) => {
  const repositories = await createPostgresTestRepositories(t);
  const user = await repositories.createTestUser();
  await seedDefaultWorkspace(repositories, user.id);

  const uniqueToken = `zzbodytoken${crypto.randomUUID().replaceAll('-', '')}`;

  await repositories.contentRepository.upsertNote(user.id, {
    path: '20 Inbox/n8n-automations/2026/04/body-only-search.md',
    type: 'event',
    title: 'Generic inbox capture',
    projectSlug: 'n8n-automations',
    workspaceSlug: 'default',
    status: 'active',
    tags: ['inbox'],
    occurredAt: '2026-04-27',
    sourceChannel: 'test',
    summary: 'Short summary without the searchable token.',
    markdown: `# Internal note\n\nConfigure ${uniqueToken} before deploying.`,
    metadata: {},
    origin: 'postgres',
    source: 'test',
    links: [],
  });

  const mockEmbeddingGateway = {
    generateEmbeddings: async () => [],
  };
  const mockNoteEmbeddingRepository = {
    findSimilar: async () => [],
    getNotesEmbeddings: async () => [],
  };

  const logger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
  const vectorChunkSearch = new VectorChunkSearchService(
    mockNoteEmbeddingRepository,
    { publishQueryEmbedding: async () => ({ embeddings: [], model: 'worker-embedding-model' }) },
    repositories.runtimeEnvironmentProvider,
    logger,
  );
  const result = await new QueryKnowledgeUseCase(
    repositories.contentQueryRepository,
    vectorChunkSearch,
    repositories.runtimeEnvironmentProvider,
    logger,
  ).execute(
    { query: uniqueToken, limit: 5 },
    user.id,
  );

  assert.equal(result.ok, true);
  assert.equal(result.matches.length, 1);
  assert.equal(result.matches[0].title, 'Generic inbox capture');
});

