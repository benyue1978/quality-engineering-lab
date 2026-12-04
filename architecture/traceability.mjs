import { readFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const layers = ['design', 'source', 'contracts', 'integration', 'deployment', 'runtime']
const dispositions = new Set(['verified', 'partial', 'deferred', 'not-applicable'])

function unique(values, description) {
  const seen = new Set()
  for (const value of values) {
    if (typeof value !== 'string' || !value) throw new Error(`Invalid ${description}`)
    if (seen.has(value)) throw new Error(`Duplicate ${description}: ${value}`)
    seen.add(value)
  }
  return seen
}

function containedPath(root, path) {
  const base = root instanceof URL ? fileURLToPath(root) : root
  const target = resolve(base, path)
  const fromRoot = relative(base, target)
  if (!fromRoot || isAbsolute(path) || fromRoot === '..' || fromRoot.startsWith(`..${sep}`)) {
    throw new Error(`Invalid evidence path: ${path}`)
  }
  return target
}

async function validateEvidence(item, root, jobs) {
  if (!item?.job || !item.path || !item.entryPoint) throw new Error('Incomplete external evidence entry')
  if (jobs && !Object.hasOwn(jobs, item.job)) throw new Error(`Unknown evidence job: ${item.job}`)
  const source = await readFile(containedPath(root, item.path), 'utf8').catch((cause) => {
    throw new Error(`Missing external evidence file: ${item.path}`, { cause })
  })
  const executable = source.replace(/\/\*[\s\S]*?\*\//g, '').split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => !line.startsWith('#') && !line.startsWith('//'))
  if (!executable.some((line) => line.includes(item.entryPoint))) {
    throw new Error(`Missing external check "${item.entryPoint}" in ${item.path}`)
  }
}

export async function validateRegistry(rows, { requirementIds, formalIds, formalRequirements, fitnessChecks, externalChecks, root, jobs }) {
  if (!Array.isArray(rows)) throw new Error('Architecture requirement registry must be an array')
  const required = unique(requirementIds, 'required architecture ID')
  const actual = unique(rows.map(({ id }) => id), 'registry ID')
  const model = unique(formalIds, 'formal command ID')
  const fitness = unique(fitnessChecks.map(({ id }) => id), 'fitness check ID')
  const fitnessOwners = new Map(fitnessChecks.map(({ id, requirementId }) => [id, requirementId]))
  const external = new Map(externalChecks.map((check) => [check.id, check]))
  const inventory = unique([...model, ...fitness, ...externalChecks.map(({ id }) => id)], 'architecture check ID')
  const mappings = new Map([...inventory].map((id) => [id, []]))
  for (const id of actual) {
    if (!required.has(id)) throw new Error(`Unknown architecture requirement ${id}`)
  }
  for (const id of required) {
    if (!actual.has(id)) throw new Error(`Missing architecture requirement ${id}`)
  }
  for (const command of unique(Object.keys(formalRequirements), 'formal assignment')) {
    if (!model.has(command)) throw new Error(`Unknown formal command assignment ${command}`)
  }
  for (const row of rows) {
    if (typeof row.owner !== 'string' || !row.owner.trim()) throw new Error(`Missing owner for ${row.id}`)
    for (const layer of layers) {
      const decision = row.layers?.[layer]
      if (!dispositions.has(decision?.disposition) || !decision.rationale?.trim()) {
        throw new Error(`Missing or invalid ${layer} decision for ${row.id}`)
      }
    }
    if (!Array.isArray(row.formalIds) || !Array.isArray(row.fitnessIds) || !Array.isArray(row.externalEvidence)) {
      throw new Error(`Invalid verification mappings for ${row.id}`)
    }
    if (row.formalIds.length + row.fitnessIds.length + row.externalEvidence.length === 0) {
      throw new Error(`Missing verification mapping for ${row.id}`)
    }
    for (const command of unique(row.formalIds, 'formal mapping')) {
      if (!model.has(command)) throw new Error(`Unknown formal command ${command} for ${row.id}`)
      if (!formalRequirements[command]?.includes(row.id)) {
        throw new Error(`Misassigned formal command ${command} for ${row.id}`)
      }
      mappings.get(command).push(row.id)
    }
    for (const check of unique(row.fitnessIds, 'fitness mapping')) {
      if (fitnessOwners.get(check) !== row.id) throw new Error(`Unknown or misassigned fitness check ${check} for ${row.id}`)
      mappings.get(check).push(row.id)
    }
    for (const id of unique(row.externalEvidence, 'external evidence mapping')) {
      const evidence = external.get(id)
      if (evidence?.requirementId !== row.id) {
        throw new Error(`Unknown or misassigned external check ${id} for ${row.id}`)
      }
      await validateEvidence(evidence, root, jobs)
      mappings.get(id).push(row.id)
    }
  }
  for (const [id, requirements] of mappings) {
    if (requirements.length === 0) throw new Error(`Missing requirement mapping for ${id}`)
    for (const assigned of formalRequirements[id] ?? []) {
      if (!requirements.includes(assigned)) throw new Error(`Missing requirement mapping for ${id} to ${assigned}`)
    }
  }
  return mappings
}

export function validateResults(expected, results) {
  const scheduled = unique(expected, 'scheduled check')
  const reported = unique(results.map(({ id }) => id), 'check result')
  for (const id of reported) {
    if (!scheduled.has(id)) throw new Error(`Unexpected result for ${id}`)
  }
  for (const id of scheduled) {
    if (!reported.has(id)) throw new Error(`Missing result for ${id}`)
  }
  for (const { id, status } of results) {
    if (status !== 'passed' && status !== 'failed') throw new Error(`Invalid status for ${id}: ${status}`)
  }
}
