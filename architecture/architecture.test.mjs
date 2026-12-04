import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { access, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'
import { dependencyCruiserVersion, extractDependencyEvidence } from './dependencies.mjs'
import { defaultEvidenceDir, designCommands, modelPath, readModelCommands, runAlloy } from './formal.mjs'
import { checkModuleAcyclic, checkPublicDatabaseEntry, observedCommands, verifyObservedGraphs } from './fitness.mjs'
import { runBoundaryFixtures, runCycleFixtures } from './fixtures.mjs'
import { externalChecks, formalRequirements, requirementIds } from './inventory.mjs'
import requirements from './requirements.json' with { type: 'json' }
import { validateRegistry, validateResults } from './traceability.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const dependencyBoundary = 'ARCH-DEP-001'
const dependencyCycles = 'ARCH-DEP-002'

function testedRevision() {
  const sha = process.env.GITHUB_SHA || execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
  assert.match(sha, /^[a-f0-9]{40}$/i, 'The tested checkout SHA must be a full Git revision')
  return sha
}

async function saveEvidence(dir, name, value) {
  const path = join(dir, name)
  await writeFile(path, JSON.stringify(value, null, 2) + '\n')
  return name
}

async function linkedResult(dir, run, id) {
  const matching = run.results.filter(({ commandId }) => commandId === id)
  assert.equal(matching.length, 1, `Expected exactly one Alloy result for ${id}`)
  const { evidencePath, ...fields } = matching[0]
  assert.ok(evidencePath && run.bounds && run.modelSha256, `Missing evidence fields for ${id}`)
  const resolved = resolve(dir, evidencePath)
  const local = relative(dir, resolved)
  assert.ok(!isAbsolute(evidencePath) && local && local !== '..' && !local.startsWith(`..${sep}`),
    `Alloy evidence must be within the invocation directory for ${id}`)
  await access(resolved)
  return { ...fields, evidencePath: local }
}

async function rejectedMapping(options) {
  const rows = requirements.map((row) => ({
    ...row,
    formalIds: row.formalIds.filter((id) => id !== 'forbiddenWorkspaceEdge'),
  }))
  const diagnostic = /Missing requirement mapping for forbiddenWorkspaceEdge/
  await assert.rejects(validateRegistry(rows, options), diagnostic)
  return { removedMapping: 'forbiddenWorkspaceEdge', expectedDiagnostic: diagnostic.source }
}

test('verify architecture requirements', async (t) => {
  const sha = testedRevision()
  console.log(`Tested architecture checkout: ${sha}`)
  await mkdir(defaultEvidenceDir, { recursive: true })
  const evidenceDir = await mkdtemp(join(defaultEvidenceDir, 'verification-'))
  const toolVersions = {
    node: process.versions.node,
    pnpm: process.env.npm_config_user_agent?.match(/^pnpm\/([^ ]+)/)?.[1],
    dependencyCruiser: dependencyCruiserVersion,
  }
  const results = []
  let preflightError
  let dependencyEvidencePath
  try {
    const source = await readFile(modelPath, 'utf8')
    const declared = readModelCommands(source)
    assert.deepEqual(declared, designCommands.map(({ id, type }) => ({ id, type })), 'Design command inventory')
    const commands = [...declared, ...observedCommands]
    const { jobs } = parse(await readFile(join(root, '.github/workflows/ci.yml'), 'utf8'))
    const fitnessChecks = [
      { id: 'publicDatabaseEntry', requirementId: dependencyBoundary, run: ({ evidence }) => checkPublicDatabaseEntry(evidence) },
      { id: 'moduleAcyclic', requirementId: dependencyCycles, run: ({ evidence }) => checkModuleAcyclic(evidence) },
      { id: 'boundaryFixtures', requirementId: dependencyBoundary, run: ({ context }) => runBoundaryFixtures({ t: context, evidenceDir }) },
      { id: 'cycleFixtures', requirementId: dependencyCycles, run: ({ context }) => runCycleFixtures({ t: context, evidenceDir }) },
      { id: 'traceabilityFixtures', requirementId: dependencyBoundary, run: ({ options }) => rejectedMapping(options) },
    ]
    const options = {
      requirementIds, formalIds: commands.map(({ id }) => id), formalRequirements,
      fitnessChecks, externalChecks, root, jobs,
    }
    const mappings = await validateRegistry(requirements, options)

    async function recorded(id, run) {
      const entry = { id, commandId: id, requirementIds: mappings.get(id), sha, toolVersions, status: 'failed' }
      results.push(entry)
      await t.test(`${entry.requirementIds.join(', ')} ${id}`, async (context) => {
        try {
          const { violations, ...verified } = await run(context)
          Object.assign(entry, verified)
          if (violations) assert.deepEqual(violations, [], JSON.stringify(violations, null, 2))
          entry.status = 'passed'
        } catch (error) {
          entry.error = error.message
          throw error
        }
      })
    }

    let design
    let designError
    try {
      design = await runAlloy({ evidenceDir })
      Object.assign(toolVersions, design.toolVersions)
    } catch (error) {
      designError = error
    }
    for (const { id } of declared) {
      await recorded(id, async () => {
        if (designError) throw designError
        return {
          ...await linkedResult(evidenceDir, design, id),
          bounds: design.bounds,
          modelSha256: design.modelSha256,
        }
      })
    }

    let evidence
    let observed
    let observationError
    try {
      evidence = await extractDependencyEvidence(root)
      dependencyEvidencePath = await saveEvidence(evidenceDir, 'dependency-evidence.json', evidence)
      observed = await verifyObservedGraphs(evidence, { evidenceDir })
      dependencyEvidencePath = await saveEvidence(evidenceDir, 'dependency-evidence.json', {
        ...evidence, graphs: observed.graphs, violations: observed.violations,
      })
    } catch (error) {
      observationError = error
    }
    for (const { id } of observedCommands) {
      await recorded(id, async () => {
        if (observationError) throw observationError
        const violations = observed.violations.filter(({ commandId }) => commandId === id)
        return {
          ...await linkedResult(evidenceDir, observed, id),
          violations,
          bounds: observed.bounds,
          modelSha256: observed.modelSha256,
        }
      })
    }

    for (const { id, run } of fitnessChecks) {
      await recorded(id, async (context) => {
        if (!evidence && ['publicDatabaseEntry', 'moduleAcyclic'].includes(id)) throw observationError
        const details = await run({ context, evidence, options })
        const evidencePath = await saveEvidence(evidenceDir, `${id}.json`, details)
        if (Array.isArray(details)) {
          return { result: details.length === 0 ? 'pass' : 'violation', evidencePath, violations: details }
        }
        return { result: 'pass', evidencePath }
      })
    }
    validateResults([...commands, ...fitnessChecks].map(({ id }) => id), results)
  } catch (error) {
    preflightError = error.message
    throw error
  } finally {
    await saveEvidence(evidenceDir, 'summary.json', {
      sha, toolVersions, preflightError, results,
      dependencyEvidencePath,
    })
    console.log(`Architecture evidence: ${relative(root, evidenceDir)}`)
  }
})
