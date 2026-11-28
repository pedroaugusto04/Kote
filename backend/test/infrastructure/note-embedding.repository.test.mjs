import test from 'node:test';
import assert from 'node:assert/strict';

import { PostgresNoteEmbeddingRepository } from '../../dist/infrastructure/repositories/note-embedding.repository.js';

test('findSimilar scopes vector comparisons by model, dimensions, workspace and project', async () => {
  const queries = [];
  const database = {
    getPool() {
      return {
        async query(sql, params) {
          queries.push({ sql, params });
          return { rows: [] };
        },
      };
    },
  };

  const repository = new PostgresNoteEmbeddingRepository(database);
  const result = await repository.findSimilar('user-1', [0.1, 0.2], {
    limit: 8,
    representation: 'raw',
    model: 'test-model',
    minSimilarity: 0.65,
    workspaceId: 'workspace-id',
    projectId: 'project-id',
  });

  assert.deepEqual(result, []);
  assert.equal(queries.length, 1);
  assert.match(queries[0].sql, /e\.representation = \$5/);
  assert.match(queries[0].sql, /e\.model = \$6/);
  assert.match(queries[0].sql, /vector_dims\(e\.embedding\) = \$7/);
  assert.match(queries[0].sql, /n\.workspace_id = \$8/);
  assert.match(queries[0].sql, /n\.project_id = \$9/);
  assert.deepEqual(queries[0].params, ['user-1', '[0.1,0.2]', 0.65, 8, 'raw', 'test-model', 2, 'workspace-id', 'project-id']);
});
