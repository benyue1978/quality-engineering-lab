import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { validateRegistry, validateResults } from './traceability.mjs'

const options = {
  requirementIds: ['ARCH-DEP-001'],
  formalIds: ['legalTopology', 'forbiddenWorkspaceEdge'],
  formalRequirements: { legalTopology: ['ARCH-DEP-001'], forbiddenWorkspaceEdge: ['ARCH-DEP-001'] },
  externalChecks: [{ id: 'external', requirementId: 'ARCH-DEP-001', job: 'quick', path: 'scripts/vercel-config.test.mjs', entryPoint: 'builds Vercel API routing' }],
  fitnessChecks: [{ id: 'publicDatabaseEntry', requirementId: 'ARCH-DEP-001' }],
  root: new URL('../', import.meta.url),
}
const valid = [{
  id: 'ARCH-DEP-001',
  owner: 'Architecture maintainers',
  layers: Object.fromEntries(['design', 'source', 'contracts', 'integration', 'deployment', 'runtime']
    .map((layer) => [layer, { disposition: 'verified', rationale: 'Fixture' }])),
  formalIds: ['legalTopology', 'forbiddenWorkspaceEdge'],
  fitnessIds: ['publicDatabaseEntry'],
  externalEvidence: ['external'],
}]

test('traceability accepts complete mappings and exposes all related requirement IDs', async () => {
  const mapped = await validateRegistry(valid, options)
  assert.deepEqual(mapped.get('forbiddenWorkspaceEdge'), ['ARCH-DEP-001'])
})

test('traceability rejects registry changes that leave an inventory item uncovered', async () => {
  for (const [rows, expectation] of [
    [[], /ARCH-DEP-001/],
    [[{ ...valid[0], formalIds: ['legalTopology'] }], /forbiddenWorkspaceEdge/],
    [[{ ...valid[0], formalIds: ['typo'] }], /typo/],
    [[{ ...valid[0], fitnessIds: ['typo'] }], /typo/],
    [[{ ...valid[0], id: 'ARCH-UNKNOWN-001' }], /ARCH-UNKNOWN-001/],
    [[{ ...valid[0], externalEvidence: [] }], /external/],
    [[{ ...valid[0], externalEvidence: ['external', 'external'] }], /Duplicate.*external/],
    [[{ ...valid[0], externalEvidence: ['unknown'] }], /unknown/],
  ]) {
    await assert.rejects(validateRegistry(rows, options), expectation)
  }
})

test('result completeness rejects missing, unexpected and duplicated checks', () => {
  const expected = ['legalTopology', 'publicDatabaseEntry']
  assert.doesNotThrow(() => validateResults(expected, expected.map((id) => ({ id, status: 'passed' }))))
  assert.throws(() => validateResults(expected, [{ id: 'legalTopology', status: 'passed' }]), /publicDatabaseEntry/)
  assert.throws(() => validateResults(expected, [{ id: 'unknown', status: 'passed' }]), /unknown/)
  assert.throws(() => validateResults(expected, [
    { id: 'legalTopology', status: 'passed' }, { id: 'legalTopology', status: 'passed' },
  ]), /Duplicate.*legalTopology/)
})

test('traceability rejects formal commands associated with the wrong requirement', async () => {
  const other = {
    ...valid[0],
    id: 'ARCH-DEP-002',
    formalIds: ['forbiddenWorkspaceEdge'],
    fitnessIds: [],
    externalEvidence: [],
  }
  await assert.rejects(validateRegistry([
    { ...valid[0], formalIds: ['legalTopology'] }, other,
  ], { ...options, requirementIds: ['ARCH-DEP-001', 'ARCH-DEP-002'] }), /ARCH-DEP-002.*forbiddenWorkspaceEdge|forbiddenWorkspaceEdge.*ARCH-DEP-002/)
})

test('traceability rejects external evidence files or checks that no longer exist', async () => {
  for (const entry of [{ path: 'missing-file' }, { entryPoint: 'deleted-check' }]) {
    const checks = [{ ...options.externalChecks[0], ...entry }]
    await assert.rejects(validateRegistry(valid, { ...options, externalChecks: checks }), /missing-file|deleted-check/)
  }
})

test('comments do not preserve external executable check references', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'architecture-traceability-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const entryPoint = "test('an existing check'"
  const externalChecks = [{ ...options.externalChecks[0], path: 'fixture.mjs', entryPoint }]
  await writeFile(join(root, 'fixture.mjs'), `// ${entryPoint}
/*
${entryPoint}
*/
`)
  await assert.rejects(validateRegistry(valid, { ...options, root, externalChecks }), /Missing external check/)
})
