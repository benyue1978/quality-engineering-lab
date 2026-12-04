import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { extractDependencyEvidence, workspaces } from './dependencies.mjs';
import { checkModuleAcyclic, checkPublicDatabaseEntry, verifyObservedGraphs } from './fitness.mjs';

export const deepHealthImport = "import { schema } from '../../database/src/schema.ts';\nvoid schema;\n";
export const publicHealthImport = "import { schema } from '@lab/database';\nvoid schema;\n";

async function write(root, path, content) {
  const target = join(root, path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, typeof content === 'string' ? content : JSON.stringify(content, null, 2) + '\n');
}

export async function createDependencyFixture(t, options = {}) {
  const root = await mkdtemp(join(tmpdir(), 'architecture-dependencies-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const workspace of workspaces) {
    const databaseExports = workspace === 'database' && {
      exports: { '.': { types: './dist/schema.d.ts', default: './dist/schema.js' } },
    };
    await write(root, `${workspace}/package.json`, {
      name: `@lab/${workspace}`, type: 'module', ...databaseExports, ...options.manifests?.[workspace],
    });
    await write(root, `${workspace}/tsconfig.json`, {
      compilerOptions: {
        module: 'NodeNext',
        paths: workspace === 'frontend' ? { '~db/*': ['../database/src/*'] } : {},
      },
      include: ['src'],
    });
  }
  await write(root, 'database/tsconfig.build.json', {
    extends: './tsconfig.json',
    compilerOptions: { rootDir: 'src', outDir: 'dist', declaration: true },
  });
  if (options.sources !== false) {
    await write(root, 'database/src/schema.ts', "export const schema = 'schema';\nexport type Schema = typeof schema;\n");
  }
  for (const workspace of workspaces) {
    if (options[workspace]) await write(root, `${workspace}/src/health.ts`, options[workspace]);
  }
  for (const [path, content] of Object.entries(options.files ?? {})) await write(root, path, content);

  return { root, write: (path, content) => write(root, path, content) };
}

export async function observeDependencyFixture(root, evidenceDir) {
  const evidence = await extractDependencyEvidence(root);
  const { graphs, results, violations, bounds, toolVersions, modelSha256 } =
    await verifyObservedGraphs(evidence, { evidenceDir });
  return {
    ...evidence, graphs, results, bounds, toolVersions, modelSha256,
    violations: [...violations, ...checkPublicDatabaseEntry(evidence), ...checkModuleAcyclic(evidence)],
  };
}

const legalManifest = { backend: { dependencies: { '@lab/database': 'workspace:*' } } };
const legalProjection = { source: [['backend', 'database']], manifest: [['backend', 'database']] };

function assertObservation(observation, graphs, boundary, acyclic) {
  assert.deepEqual(observation.graphs, graphs);
  assert.deepEqual(observation.results.map(({ commandId, result }) => [commandId, result]), [
    ['observedWitness', 'SAT'], ['observedBoundary', boundary], ['observedAcyclic', acyclic],
  ]);
}

export async function runBoundaryFixtures({ t, evidenceDir }) {
  if (!evidenceDir) {
    evidenceDir = await mkdtemp(join(tmpdir(), 'architecture-boundary-evidence-'));
    t.after(() => rm(evidenceDir, { recursive: true, force: true }));
  }
  const health = await createDependencyFixture(t, { backend: deepHealthImport, manifests: legalManifest });
  const deep = await observeDependencyFixture(health.root, evidenceDir);
  assertObservation(deep, legalProjection, 'UNSAT', 'UNSAT');
  assert.deepEqual(deep.violations.map(({ commandId, requirementId, evidence }) =>
    [commandId, requirementId, evidence[0].specifier]), [
    ['publicDatabaseEntry', 'ARCH-DEP-001', '../../database/src/schema.ts'],
  ]);

  await health.write('backend/src/health.ts', publicHealthImport);
  const publicEntry = await observeDependencyFixture(health.root, evidenceDir);
  assertObservation(publicEntry, legalProjection, 'UNSAT', 'UNSAT');
  assert.deepEqual(publicEntry.violations, []);

  const prohibited = await createDependencyFixture(t, {
    frontend: "export { schema } from '~db/schema';\n",
    manifests: legalManifest,
  });
  const frontend = await observeDependencyFixture(prohibited.root, evidenceDir);
  assertObservation(frontend, { ...legalProjection, source: [['frontend', 'database']] }, 'SAT', 'UNSAT');
  assert.deepEqual(frontend.violations.map(({ requirementId, relation, evidence }) =>
    [requirementId, relation, evidence[0].fromFile, evidence[0].toFile]), [
    ['ARCH-DEP-001', 'source', 'frontend/src/health.ts', 'database/src/schema.ts'],
  ]);

  const manifestFixture = await createDependencyFixture(t, {
    backend: publicHealthImport,
    manifests: { testing: { devDependencies: { '@lab/backend': 'workspace:*' } } },
  });
  const manifest = await observeDependencyFixture(manifestFixture.root, evidenceDir);
  assertObservation(manifest, { ...legalProjection, manifest: [['testing', 'backend']] }, 'SAT', 'UNSAT');
  assert.deepEqual(manifest.violations.map(({ requirementId, relation, evidence }) =>
    [requirementId, relation, evidence[0].manifest]), [['ARCH-DEP-001', 'manifest', 'testing/package.json']]);
  return { deep, public: publicEntry, frontend, manifest };
}

export async function runCycleFixtures({ t, evidenceDir }) {
  if (!evidenceDir) {
    evidenceDir = await mkdtemp(join(tmpdir(), 'architecture-cycle-evidence-'));
    t.after(() => rm(evidenceDir, { recursive: true, force: true }));
  }
  const workspaceFixture = await createDependencyFixture(t, {
    backend: publicHealthImport,
    manifests: { ...legalManifest, database: { optionalDependencies: { '@lab/backend': 'workspace:*' } } },
  });
  const workspace = await observeDependencyFixture(workspaceFixture.root, evidenceDir);
  assertObservation(workspace, { ...legalProjection, manifest: [['backend', 'database'], ['database', 'backend']] }, 'SAT', 'SAT');
  assert.deepEqual(workspace.violations.map(({ commandId }) => commandId), ['observedBoundary', 'observedAcyclic']);
  assert.deepEqual(workspace.violations[1].cycle, ['backend', 'database', 'backend']);

  const moduleFixture = await createDependencyFixture(t, {
    files: {
      'backend/src/a.ts': "export { b } from './b.ts';\nexport const a = 'a';\n",
      'backend/src/b.ts': "export { a } from './a.ts';\nexport const b = 'b';\n",
    },
  });
  const module = await observeDependencyFixture(moduleFixture.root, evidenceDir);
  const emptyProjection = { source: [], manifest: [] };
  assertObservation(module, emptyProjection, 'UNSAT', 'UNSAT');
  assert.deepEqual(module.violations.map(({ commandId, cycle }) => [commandId, cycle]), [
    ['moduleAcyclic', ['backend/src/a.ts', 'backend/src/b.ts', 'backend/src/a.ts']],
  ]);

  const emptyFixture = await createDependencyFixture(t);
  const empty = await observeDependencyFixture(emptyFixture.root, evidenceDir);
  assertObservation(empty, emptyProjection, 'UNSAT', 'UNSAT');
  assert.deepEqual(empty.violations, []);
  return { workspace, module, empty };
}
