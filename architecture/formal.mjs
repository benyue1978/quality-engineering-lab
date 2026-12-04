import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { link, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, matchesGlob, relative, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import alloy from './alloy-tool.json' with { type: 'json' };

const execute = promisify(execFile);
const relations = ['source', 'manifest', 'runtime'];
const workspaceAtoms = new Set(['Frontend$0', 'Backend$0', 'Database$0', 'Testing$0']);
const roleAtoms = new Set(['Browser$0', 'Ingress$0', 'Api$0', 'Postgres$0', 'Initializer$0', 'Runner$0']);
const backendDatabase = [['Backend$0', 'Database$0']];
const solverTimeout = 60_000;

export const modelPath = fileURLToPath(new URL('./topology.als', import.meta.url));
export const modelBounds = 'exactly 4 Workspace, exactly 6 Role, exactly 1 Graph';
export const defaultEvidenceDir = fileURLToPath(new URL('../artifacts/architecture/', import.meta.url));

export const designCommands = [
  { id: 'legalTopology', type: 'run', result: 'SAT', relations: {
    source: backendDatabase,
    manifest: backendDatabase,
    runtime: [
      ['Browser$0', 'Ingress$0'], ['Ingress$0', 'Api$0'], ['Api$0', 'Postgres$0'],
      ['Initializer$0', 'Postgres$0'], ['Runner$0', 'Api$0'],
    ],
  } },
  { id: 'legalWorkspaceBoundary', type: 'check', result: 'UNSAT' },
  { id: 'legalWorkspaceAcyclic', type: 'check', result: 'UNSAT' },
  { id: 'legalRuntimePaths', type: 'check', result: 'UNSAT' },
  { id: 'forbiddenWorkspaceEdge', type: 'check', result: 'SAT', relations: {
    source: [['Frontend$0', 'Database$0']],
  } },
  { id: 'workspaceCycle', type: 'check', result: 'SAT', relations: {
    source: [...backendDatabase, ['Database$0', 'Backend$0']],
  } },
  { id: 'forbiddenRuntimePath', type: 'check', result: 'SAT', relations: {
    runtime: [['Browser$0', 'Postgres$0']],
  } },
];

export function readModelCommands(source) {
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\/|(?:\/\/|--)[^\r\n]*/g, ' ');
  const commands = new Map();
  for (const [, id, type] of withoutComments.matchAll(/(?:^|\s)([A-Za-z_][\w']*)\s*:\s*(run|check)\b/g)) {
    if (commands.has(id)) throw new Error(`Duplicate Alloy model command ${id}`);
    commands.set(id, type);
  }
  return [...commands].map(([id, type]) => ({ id, type }));
}

export function verifyAlloyCommandList(output, commands, select) {
  const declared = new Map();
  for (const [index, line] of output.trim().split(/\r?\n/).entries()) {
    const entry = line.match(/^(\d+) \. (Run|Check) ([A-Za-z_$][\w$']*)(?:\s|$)/);
    if (!entry || Number(entry[1]) !== index) throw new Error(`Invalid Alloy command list at index ${index}`);
    const [, , type, id] = entry;
    if (declared.has(id)) throw new Error(`Duplicate Alloy model command ${id}`);
    declared.set(id, type.toLowerCase());
  }
  const selected = new Map([...declared].filter(([id]) => matchesGlob(id, select)));
  for (const { id, type } of commands) {
    if (!selected.has(id)) throw new Error(`Alloy model selection is missing command ${id}`);
    if (selected.get(id) !== type) throw new Error(`Alloy model command ${id} has unexpected type ${selected.get(id)}`);
    selected.delete(id);
  }
  for (const id of selected.keys()) {
    throw new Error(`Alloy model selection has unexpected command ${id}`);
  }
}

function tupleKeys(tuples) {
  return tuples.map((tuple) => tuple.join('->')).sort().join(',');
}

function readRelations(command, expected) {
  const { id } = expected;
  if (!Array.isArray(command.solution) || command.solution.length === 0) {
    throw new Error(`Alloy command ${id} returned an invalid solution list`);
  }
  const instances = command.solution[0]?.instances;
  if (!Array.isArray(instances) || instances.length === 0) {
    throw new Error(`Alloy command ${id} returned no solution instance`);
  }
  const graph = instances[0]?.values?.Graph$0;
  if (!graph || typeof graph !== 'object' || Array.isArray(graph)) {
    throw new Error(`Alloy command ${id} returned no Graph$0 in the solution instance`);
  }
  for (const relation of relations) {
    const tuples = graph[relation];
    const atoms = relation === 'runtime' ? roleAtoms : workspaceAtoms;
    if (!Array.isArray(tuples) || tuples.some((tuple) =>
      !Array.isArray(tuple) || tuple.length !== 2 || tuple.some((atom) => !atoms.has(atom)))) {
      throw new Error(`Alloy command ${id} returned malformed ${relation} relation`);
    }
    const wanted = expected.relations?.[relation];
    if (wanted !== undefined && tupleKeys(tuples) !== tupleKeys(wanted)) {
      throw new Error(`Alloy command ${id} returned unexpected ${relation} witness: ${JSON.stringify(tuples)}`);
    }
  }
  return Object.fromEntries(relations.map((relation) => [relation, graph[relation]]));
}

export function readAlloyReceipt(receipt, expected, bounds) {
  let parsed;
  try {
    parsed = JSON.parse(receipt);
  } catch (cause) {
    throw new Error('Alloy receipt is not valid JSON', { cause });
  }
  const commands = parsed?.commands;
  if (!commands || typeof commands !== 'object' || Array.isArray(commands)) {
    throw new Error('Alloy receipt has an invalid command inventory');
  }
  const expectedIds = new Set(expected.map(({ id }) => id));
  if (expectedIds.size === 0 || expectedIds.size !== expected.length) {
    throw new Error('Expected Alloy command inventory must be nonempty and unique');
  }
  for (const id of expectedIds) {
    if (!Object.hasOwn(commands, id)) throw new Error(`Alloy receipt is missing command ${id}`);
  }
  for (const id of Object.keys(commands)) {
    if (!expectedIds.has(id)) throw new Error(`Alloy receipt has unexpected command ${id}`);
  }
  return expected.map((expectation) => {
    const { id, type } = expectation;
    const command = commands[id];
    if (!command || command.name !== id) throw new Error(`Alloy command ${id} has a mismatched name`);
    if (!['run', 'check'].includes(type) || command.type !== type) {
      throw new Error(`Alloy command ${id} has unexpected type ${command.type}`);
    }
    if (bounds && (!Array.isArray(command.scopes) || command.scopes.join(', ') !== bounds)) {
      throw new Error(`Alloy command ${id} has unexpected bounds; expected ${bounds}`);
    }
    const result = Object.hasOwn(command, 'solution') ? 'SAT' : 'UNSAT';
    const witnessRelations = result === 'SAT' ? readRelations(command, expectation) : undefined;
    if (expectation.result !== undefined && result !== expectation.result) {
      throw new Error(`Alloy command ${id} expected ${expectation.result}, got ${result}`);
    }
    return {
      commandId: id, type, result,
      ...(witnessRelations && { relations: witnessRelations }),
    };
  });
}

async function checkedProcess(executable, args, timeout, label) {
  try {
    return await execute(executable, args, { timeout, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024 });
  } catch (cause) {
    if (cause.killed) throw new Error(`${label} timed out after ${timeout} ms`, { cause });
    throw new Error(`${label} failed (${cause.code ?? cause.signal ?? 'unknown exit status'})`, { cause });
  }
}

export async function runAlloyCli({ executable, args, outputDir, commands, timeout, bounds }) {
  await checkedProcess(executable, args, timeout, 'Alloy CLI');
  const receipt = await readFile(join(outputDir, 'receipt.json'), 'utf8');
  return readAlloyReceipt(receipt, commands, bounds);
}

async function verifyJar(jarPath) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(jarPath)) hash.update(chunk);
  if (hash.digest('hex') !== alloy.sha256) {
    throw new Error(`Alloy ${alloy.version} JAR failed SHA-256 verification`);
  }
  return jarPath;
}

async function getJar(jarPath) {
  if (jarPath) return verifyJar(resolve(jarPath));

  const cache = join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'quality-engineering-lab', 'alloy');
  const installed = join(cache, `alloy-${alloy.version}.jar`);
  try {
    return await verifyJar(installed);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  await mkdir(cache, { recursive: true });
  const temporary = await mkdtemp(join(cache, '.download-'));
  const download = join(temporary, 'alloy.jar');
  try {
    const response = await fetch(alloy.url, { signal: AbortSignal.timeout(120_000) });
    if (!response.ok) throw new Error(`Alloy download returned HTTP ${response.status}`);
    await pipeline(response.body, createWriteStream(download, { flags: 'wx' }));
    await verifyJar(download);
    try {
      await link(download, installed);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    return await verifyJar(installed);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

export async function runAlloy({
  model = modelPath,
  commands = designCommands,
  select = '*',
  evidenceDir = defaultEvidenceDir,
  jarPath = process.env.ALLOY_JAR,
} = {}) {
  const source = await readFile(model);
  const { stderr, stdout } = await checkedProcess('java', ['-version'], 10_000, `Java ${alloy.javaMajor}`);
  const java = (stderr || stdout).match(/version "(\d+[^"]*)"/)?.[1];
  if (Number(java?.split('.')[0]) !== alloy.javaMajor) {
    throw new Error(`Expected Java ${alloy.javaMajor}, got ${java ?? 'an unrecognized version'}`);
  }
  const jar = await getJar(jarPath);
  const { stdout: commandList } = await checkedProcess('java', ['-jar', jar, 'commands', model],
    solverTimeout, 'Alloy command listing');
  verifyAlloyCommandList(commandList, commands, select);
  const modelSha256 = createHash('sha256').update(source).digest('hex');
  const toolVersions = { alloy: alloy.version, java, node: process.versions.node };
  await mkdir(evidenceDir, { recursive: true });
  const invocationDir = await mkdtemp(join(evidenceDir, 'alloy-'));
  const outputDir = join(invocationDir, 'output');
  const results = await runAlloyCli({
    executable: 'java',
    args: ['-jar', jar, 'exec', '-c', select, '-t', 'json', '-o', outputDir, model],
    outputDir,
    commands,
    timeout: solverTimeout,
    bounds: modelBounds,
  });
  const evidence = relative(evidenceDir, join(outputDir, 'receipt.json')).split(sep).join('/');
  return {
    results: results.map((result) => ({ ...result, evidencePath: evidence })),
    toolVersions,
    bounds: modelBounds,
    outputDir,
    modelSha256,
  };
}

async function main() {
  const { results, toolVersions, bounds, outputDir, modelSha256 } = await runAlloy();
  const summaryPath = join(outputDir, 'design-summary.json');
  await writeFile(summaryPath, JSON.stringify({ modelSha256, toolVersions, bounds, results }, null, 2) + '\n');
  for (const result of results) console.log(`${result.commandId}: ${result.result}`);
  console.log(`Alloy ${toolVersions.alloy}, Java ${toolVersions.java}, Node ${toolVersions.node}`);
  console.log(`Bounds: ${bounds}`);
  console.log(`Model SHA-256: ${modelSha256}`);
  console.log(`Evidence: ${relative(process.cwd(), summaryPath)}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main().catch((error) => {
    console.error(error.message);
    if (error.cause?.stderr) console.error(error.cause.stderr.trim());
    process.exitCode = 1;
  });
}
