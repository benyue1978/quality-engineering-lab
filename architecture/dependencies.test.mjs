import { access, rm } from 'node:fs/promises';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { extractDependencyEvidence } from './dependencies.mjs';
import { checkPublicDatabaseEntry, projectWorkspaceGraphs } from './fitness.mjs';
import { createDependencyFixture, runBoundaryFixtures, runCycleFixtures } from './fixtures.mjs';

test('extracts the public workspace package from checked-in source without dist', async (t) => {
  const { root } = await createDependencyFixture(t, { backend: "import { schema } from '@lab/database';\nvoid schema;" });
  const evidence = await extractDependencyEvidence(root);
  assert.deepEqual(evidence.sourceEdges, [{
    fromFile: 'backend/src/health.ts', specifier: '@lab/database', toFile: 'database/src/schema.ts',
    fromWorkspace: 'backend', toWorkspace: 'database',
  }]);
  await assert.rejects(access(join(root, 'database', 'dist')), { code: 'ENOENT' });
});

test('extracts relative, aliased, type-only, re-export and literal dynamic edges', async (t) => {
  const { root } = await createDependencyFixture(t, {
    frontend: [
      "import type { Schema } from '~db/schema';", "export type { Schema };",
      "export { schema } from '../../database/src/schema.ts';",
      "export const load = () => import('~db/schema.ts');",
      'export const computed = (name: string) => import(name);',
    ].join('\n'),
  });
  const { sourceEdges, scopeLimits } = await extractDependencyEvidence(root);
  assert.deepEqual(sourceEdges.map(({ fromWorkspace, toWorkspace, specifier }) => [fromWorkspace, toWorkspace, specifier]), [
    ['frontend', 'database', '../../database/src/schema.ts'],
    ['frontend', 'database', '~db/schema'],
    ['frontend', 'database', '~db/schema.ts'],
  ]);
  assert.deepEqual(scopeLimits, [{ file: 'frontend/src/health.ts', line: 5, kind: 'nonliteral import' }]);
});

test('independently extracts workspace manifest dependencies across all four dependency fields', async (t) => {
  const { root } = await createDependencyFixture(t, { manifests: {
    backend: { dependencies: { '@lab/database': 'workspace:*', fastify: '*' } },
    frontend: { devDependencies: { '@lab/testing': 'workspace:*' } },
    database: { optionalDependencies: { '@lab/frontend': 'workspace:*' } },
    testing: { peerDependencies: { '@lab/backend': '*' } },
  } });
  const { manifestEdges } = await extractDependencyEvidence(root);
  assert.deepEqual(manifestEdges, [
    ['backend', 'database', 'dependencies'], ['database', 'frontend', 'optionalDependencies'],
    ['frontend', 'testing', 'devDependencies'], ['testing', 'backend', 'peerDependencies'],
  ].map(([fromWorkspace, toWorkspace, field]) => ({
    fromWorkspace, toWorkspace, field, manifest: `${fromWorkspace}/package.json`, name: `@lab/${toWorkspace}`,
  })));
});

test('fails on unresolved first-party imports with a source location', async (t) => {
  for (const specifier of ['~db/not-found', '@lab/unknown', '../../database/src/not-found.ts']) {
    const { root } = await createDependencyFixture(t, { frontend: `export const load = () => import('${specifier}');` });
    await assert.rejects(extractDependencyEvidence(root), (error) =>
      error.message.includes('frontend/src/health.ts:1') && error.message.includes(specifier));
  }
});

test('fails when workspace inputs are missing or no sources were found', async (t) => {
  const { root } = await createDependencyFixture(t);
  await rm(join(root, 'testing', 'tsconfig.json'));
  await assert.rejects(extractDependencyEvidence(root), /testing\/tsconfig\.json/);
  const empty = await createDependencyFixture(t, { sources: false });
  await assert.rejects(extractDependencyEvidence(empty.root), /no first-party sources/i);
});

test('file-level fitness rejects a deep import before accepting the public fixture edit', async (t) => {
  const result = await runBoundaryFixtures({ t });
  assert.equal(result.deep.violations[0].requirementId, 'ARCH-DEP-001');
  assert.deepEqual(result.deep.graphs, result.public.graphs);
  assert.deepEqual(result.public.violations, []);
  assert.equal(result.frontend.violations[0].relation, 'source');
  assert.equal(result.manifest.violations[0].relation, 'manifest');
});

test('validates exact source and manifest graph binding including cycles and empty relations', async (t) => {
  const result = await runCycleFixtures({ t });
  assert.deepEqual(result.workspace.violations.map(({ requirementId, relation }) => [requirementId, relation]), [
    ['ARCH-DEP-001', 'manifest'], ['ARCH-DEP-002', 'manifest'],
  ]);
  assert.deepEqual(result.module.violations[0].cycle, ['backend/src/a.ts', 'backend/src/b.ts', 'backend/src/a.ts']);
  assert.deepEqual(result.empty.graphs, { source: [], manifest: [] });
});

test('retains a self-referential workspace manifest as a cycle', async (t) => {
  const { root } = await createDependencyFixture(t, {
    manifests: { backend: { dependencies: { '@lab/backend': 'workspace:*' } } },
  });
  const evidence = await extractDependencyEvidence(root);
  assert.deepEqual(projectWorkspaceGraphs(evidence), { source: [], manifest: [['backend', 'backend']] });
});

test('manifests resolve workspace aliases and reject unknown workspace targets', async (t) => {
  const { root, write } = await createDependencyFixture(t, {
    manifests: { backend: { dependencies: { schema: 'workspace:@lab/database@*' } } },
  });
  const { manifestEdges } = await extractDependencyEvidence(root);
  assert.equal(manifestEdges[0].toWorkspace, 'database');
  await write('backend/package.json', {
    name: '@lab/backend', dependencies: { '@lab/database': 'workspace:@lab/missing@*' },
  });
  await assert.rejects(extractDependencyEvidence(root), /Unknown workspace dependency.*@lab\/missing/);
});

test('retains deep workspace package subpaths for file-level boundary evidence', async (t) => {
  const { root } = await createDependencyFixture(t, {
    backend: "export const load = () => import(`@lab/database/src/schema.ts`);",
  });
  const evidence = await extractDependencyEvidence(root);
  assert.deepEqual(evidence.sourceEdges, [{
    fromFile: 'backend/src/health.ts', specifier: '@lab/database/src/schema.ts',
    toFile: 'database/src/schema.ts', fromWorkspace: 'backend', toWorkspace: 'database',
  }]);
  assert.equal(checkPublicDatabaseEntry(evidence)[0].requirementId, 'ARCH-DEP-001');
});
