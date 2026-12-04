import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { defaultEvidenceDir, modelBounds, modelPath, runAlloy } from './formal.mjs';

const atoms = new Map([
  ['backend', 'Backend'], ['database', 'Database'], ['frontend', 'Frontend'], ['testing', 'Testing'],
]);

export const observedCommands = [
  { id: 'observedWitness', type: 'run' },
  { id: 'observedBoundary', type: 'check' },
  { id: 'observedAcyclic', type: 'check' },
];

function project(edges) {
  const pairs = new Set();
  for (const { fromWorkspace, toWorkspace } of edges) {
    if (!atoms.has(fromWorkspace) || !atoms.has(toWorkspace)) {
      throw new Error(`Unknown observed workspace tuple ${fromWorkspace} -> ${toWorkspace}`);
    }
    pairs.add(`${fromWorkspace}:${toWorkspace}`);
  }
  return [...pairs].sort().map((pair) => pair.split(':'));
}

export function projectWorkspaceGraphs({ sourceEdges, manifestEdges }) {
  return {
    source: project(sourceEdges.filter(({ fromWorkspace, toWorkspace }) => fromWorkspace !== toWorkspace)),
    manifest: project(manifestEdges),
  };
}

function alloyRelation(tuples) {
  return tuples.length ? tuples.map(([from, to]) => `${atoms.get(from)}->${atoms.get(to)}`).join(' + ') : 'none->none';
}

function observedSource({ source, manifest }) {
  return `
one sig ViolationEvidence {
  forbiddenSource, forbiddenManifest: Workspace -> Workspace
} {
  forbiddenSource = { from, to: Workspace | from->to in Graph.source and not allowed[from->to] }
  forbiddenManifest = { from, to: Workspace | from->to in Graph.manifest and not allowed[from->to] }
}
pred observed {
  Graph.source = ${alloyRelation(source)}
  Graph.manifest = ${alloyRelation(manifest)}
  no Graph.runtime
}
assert ObservedBoundary { observed implies (allowed[Graph.source] and allowed[Graph.manifest]) }
assert ObservedAcyclic { observed implies (acyclic[Graph.source] and acyclic[Graph.manifest]) }
observedWitness: run observed for ${modelBounds}
observedBoundary: check ObservedBoundary for ${modelBounds}
observedAcyclic: check ObservedAcyclic for ${modelBounds}
`;
}

// All nodes on the active DFS path have their position recorded. A back edge
// identifies the full closed cycle without including the path that reached it.
function findCycle(pairs) {
  const next = Map.groupBy(pairs, ([from]) => from);
  const finished = new Set();
  const active = new Map();
  const path = [];
  function visit(node) {
    if (active.has(node)) return [...path.slice(active.get(node)), node];
    if (finished.has(node)) return undefined;
    active.set(node, path.length);
    path.push(node);
    for (const [, target] of next.get(node) ?? []) {
      const cycle = visit(target);
      if (cycle) return cycle;
    }
    path.pop();
    active.delete(node);
    finished.add(node);
    return undefined;
  }
  for (const node of next.keys()) {
    const cycle = visit(node);
    if (cycle) return cycle;
  }
  return undefined;
}

function locateTuple(edges, [from, to]) {
  return edges.filter((edge) => edge.fromWorkspace === from && edge.toWorkspace === to);
}

async function readBoundaryTuples(outputDir, commandId, graphs) {
  const receipt = JSON.parse(await readFile(join(outputDir, 'receipt.json'), 'utf8'));
  const fields = receipt.commands[commandId]?.solution?.[0]?.instances?.[0]?.values?.['ViolationEvidence$0'];
  return Object.fromEntries(Object.entries(graphs).map(([relation, tuples]) => {
    const field = relation === 'source' ? 'forbiddenSource' : 'forbiddenManifest';
    const observed = fields?.[field];
    if (!Array.isArray(observed)) throw new Error(`Missing ${commandId} counterexample field ${field}`);
    const workspaceTuples = new Map(tuples.map((tuple) => [
      JSON.stringify(tuple.map((workspace) => atoms.get(workspace) + '$0')), tuple,
    ]));
    const mapped = observed.map((tuple) => workspaceTuples.get(JSON.stringify(tuple)));
    if (mapped.includes(undefined) || new Set(mapped).size !== mapped.length) {
      throw new Error(`Unexpected ${commandId} tuple in ${field}`);
    }
    return [relation, mapped];
  }));
}

export async function verifyObservedGraphs(evidence, { evidenceDir = defaultEvidenceDir } = {}) {
  const graphs = projectWorkspaceGraphs(evidence);
  const relations = {
    source: graphs.source.map((tuple) => tuple.map((workspace) => atoms.get(workspace) + '$0')),
    manifest: graphs.manifest.map((tuple) => tuple.map((workspace) => atoms.get(workspace) + '$0')),
    runtime: [],
  };
  await mkdir(evidenceDir, { recursive: true });
  const modelDir = await mkdtemp(join(evidenceDir, 'observed-model-'));
  const model = join(modelDir, 'observed.als');
  await writeFile(model, await readFile(modelPath, 'utf8') + observedSource(graphs));
  const commands = [
    { ...observedCommands[0], result: 'SAT', relations },
    ...observedCommands.slice(1).map((command) => ({ ...command, relations })),
  ];
  const alloy = await runAlloy({ model, commands, select: 'observed*', evidenceDir });
  const [, boundary, acyclic] = alloy.results;
  const forbidden = boundary.result === 'SAT'
    ? await readBoundaryTuples(alloy.outputDir, boundary.commandId, graphs)
    : { source: [], manifest: [] };
  const violations = [];
  for (const [relation, tuples] of Object.entries(graphs)) {
    const edges = evidence[`${relation}Edges`];
    for (const tuple of forbidden[relation]) {
      violations.push({
        commandId: boundary.commandId, requirementId: 'ARCH-DEP-001', relation, tuple,
        message: `ARCH-DEP-001 prohibited ${relation} dependency ${tuple.join(' -> ')}`,
        evidence: locateTuple(edges, tuple),
      });
    }
    if (acyclic.result === 'SAT') {
      const cycle = findCycle(tuples);
      if (cycle) {
        violations.push({
          commandId: acyclic.commandId, requirementId: 'ARCH-DEP-002', relation, cycle,
          message: `ARCH-DEP-002 ${relation} workspace cycle ${cycle.join(' -> ')}`,
          evidence: cycle.slice(1).flatMap((to, index) => locateTuple(edges, [cycle[index], to])),
        });
      }
    }
  }
  // Avoid presenting a counterexample without an associated requirement and evidence.
  for (const { commandId, result } of [boundary, acyclic]) {
    if (result === 'SAT' && !violations.some((violation) => violation.commandId === commandId)) {
      throw new Error(`Could not attribute the ${commandId} Alloy counterexample`);
    }
  }
  violations.sort((a, b) => a.requirementId.localeCompare(b.requirementId, 'en'));
  return { ...alloy, graphs, violations };
}

export function checkPublicDatabaseEntry({ sourceEdges, publicDatabasePackage }) {
  return sourceEdges.filter(({ fromWorkspace, toWorkspace, specifier }) =>
    fromWorkspace === 'backend' && toWorkspace === 'database' && specifier !== publicDatabasePackage)
    .map((edge) => ({
      commandId: 'publicDatabaseEntry', requirementId: 'ARCH-DEP-001', relation: 'source',
      message: `ARCH-DEP-001 ${edge.fromFile} imports ${edge.toFile} as ${JSON.stringify(edge.specifier)}. Use ${publicDatabasePackage}.`,
      evidence: [edge],
    }));
}

export function checkModuleAcyclic({ sourceEdges }) {
  const intraWorkspace = sourceEdges.filter(({ fromWorkspace, toWorkspace }) => fromWorkspace === toWorkspace);
  const workspaces = Map.groupBy(intraWorkspace, ({ fromWorkspace }) => fromWorkspace);
  const violations = [];
  for (const [workspace, edges] of workspaces) {
    const cycle = findCycle(edges.map(({ fromFile, toFile }) => [fromFile, toFile]));
    if (cycle) {
      violations.push({
        commandId: 'moduleAcyclic', requirementId: 'ARCH-DEP-002', relation: 'source', cycle,
        message: `ARCH-DEP-002 ${workspace} module cycle ${cycle.join(' -> ')}`,
        evidence: cycle.slice(1).flatMap((toFile, index) =>
          edges.filter((edge) => edge.fromFile === cycle[index] && edge.toFile === toFile)),
      });
    }
  }
  return violations;
}
