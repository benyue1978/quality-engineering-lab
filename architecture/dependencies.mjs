import { readFile, readdir, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { findPackageJSON } from 'node:module';
import ts from 'typescript';
import { cruiseWorkspace } from './dependency-cruiser.mjs';

export const workspaces = ['backend', 'database', 'frontend', 'testing'];
export const dependencyCruiserVersion = JSON.parse(await readFile(findPackageJSON('dependency-cruiser', import.meta.url), 'utf8')).version;

const dependencyFields = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];
const generated = new Set([
  'node_modules', 'dist', 'build', 'artifacts', 'coverage', 'test-results',
  'playwright-report', 'allure-results', 'allure-report',
]);
const sourceExtension = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const relativeImport = /^(?:\.{1,2}(?:\/|$)|\/|file:)/;
const toPosix = (path) => path.split(sep).join('/');
const isExcluded = (path) => path.split('/').some((part) => generated.has(part) || part.startsWith('.'));
const diagnosticText = ({ messageText }) => ts.flattenDiagnosticMessageText(messageText, ' ');

async function readManifest(root, workspace) {
  const path = `${workspace}/package.json`;
  try {
    const manifest = JSON.parse(await readFile(join(root, path), 'utf8'));
    if (typeof manifest.name !== 'string' || !manifest.name) throw new Error('missing package name');
    for (const field of dependencyFields) {
      const entries = manifest[field];
      if (entries === undefined) continue;
      if (!entries || typeof entries !== 'object' || Array.isArray(entries) ||
          Object.values(entries).some((entry) => typeof entry !== 'string')) {
        throw new Error(`invalid ${field}`);
      }
    }
    return manifest;
  } catch (error) {
    throw new Error(`Invalid workspace manifest ${path}: ${error.message}`, { cause: error });
  }
}

function readTsconfig(root, path) {
  const config = ts.getParsedCommandLineOfConfigFile(join(root, path), {}, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic(diagnostic) {
      throw new Error(`Invalid ${path}: ${diagnosticText(diagnostic)}`);
    },
  });
  // A workspace may intentionally contain no inputs. Check overall source coverage separately.
  const errors = config.errors.filter(({ code }) => code !== 18003);
  if (errors.length) throw new Error(`Invalid ${path}: ${errors.map(diagnosticText).join(', ')}`);
  return config;
}

async function sourceFiles(root, dir) {
  const files = [];
  for (const entry of await readdir(join(root, dir), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (isExcluded(path)) continue;
    if (entry.isDirectory()) files.push(...await sourceFiles(root, path));
    if (entry.isFile() && sourceExtension.test(entry.name)) files.push(path);
  }
  return files.sort();
}

function databaseEntry(root, manifest, files) {
  const packageExports = manifest.exports;
  const entry = typeof packageExports === 'string' ? packageExports : packageExports?.['.'];
  const targets = typeof entry === 'string' ? [entry] : [entry?.types, entry?.default].filter(Boolean);
  if (!targets.length || targets.some((target) => typeof target !== 'string' || !target.startsWith('./'))) {
    throw new Error('Invalid public database export in database/package.json');
  }

  const sources = new Map(files.map((file) => [join(root, file), join(root, file)]));
  if (targets.some((target) => !sources.has(resolve(root, 'database', target)))) {
    const config = readTsconfig(root, 'database/tsconfig.build.json');
    for (const input of config.fileNames) {
      if (!sources.has(input)) continue;
      for (const output of ts.getOutputFileNames(config, input, false)) sources.set(output, input);
    }
  }
  const inputs = targets.map((target) => sources.get(resolve(root, 'database', target)));
  if (!inputs[0] || inputs.some((input) => input !== inputs[0])) {
    throw new Error('Public database export in database/package.json must map to one checked-in source');
  }
  return inputs[0];
}

function inspectImports(file, content) {
  const source = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true);
  const imports = new Map();
  const limits = [];
  const lineOf = (node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
  function reference(node, argument, kind) {
    if (argument && ts.isStringLiteralLike(argument)) imports.set(argument.text, lineOf(argument));
    else limits.push({ file, line: lineOf(node), kind: `nonliteral ${kind}` });
  }
  function inspect(node) {
    if (ts.isImportDeclaration(node) || (ts.isExportDeclaration(node) && node.moduleSpecifier)) {
      reference(node, node.moduleSpecifier, 'import');
    } else if (ts.isExternalModuleReference(node)) {
      reference(node, node.expression, 'require');
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      reference(node, node.argument.literal, 'import');
    } else if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) reference(node, node.arguments[0], 'import');
      if (ts.isIdentifier(node.expression) && node.expression.text === 'require') {
        reference(node, node.arguments[0], 'require');
      }
      if (ts.isPropertyAccessExpression(node.expression) && ts.isMetaProperty(node.expression.expression) &&
          node.expression.name.text === 'glob') {
        limits.push({ file, line: lineOf(node), kind: 'import.meta.glob' });
      }
    }
    ts.forEachChild(node, inspect);
  }
  inspect(source);
  return { imports, limits };
}

function matchesAlias(specifier, aliases) {
  return aliases.some((alias) => {
    if (!alias.includes('*')) return specifier === alias;
    const [prefix, suffix] = alias.split('*');
    return specifier.length >= prefix.length + suffix.length &&
      specifier.startsWith(prefix) && specifier.endsWith(suffix);
  });
}

function extractManifestEdges(manifests, names) {
  const edges = [];
  for (const fromWorkspace of workspaces) {
    for (const field of dependencyFields) {
      const entries = manifests[fromWorkspace][field] ?? {};
      for (const [name, version] of Object.entries(entries).sort(([a], [b]) => a.localeCompare(b, 'en'))) {
        const manifest = `${fromWorkspace}/package.json`;
        const workspaceVersion = version.startsWith('workspace:') ? version.slice('workspace:'.length) : null;
        const alias = workspaceVersion?.match(/^((?:@[^/]+\/)?[^@]+)@[^@]+$/)?.[1];
        let toWorkspace = names.get(alias ?? name);
        if (workspaceVersion?.startsWith('.')) {
          const target = toPosix(relative(root, resolve(root, fromWorkspace, workspaceVersion)));
          toWorkspace = workspaces.includes(target) ? target : undefined;
        }
        if (toWorkspace) edges.push({ fromWorkspace, toWorkspace, manifest, field, name });
        else if (workspaceVersion !== null) {
          throw new Error(`Unknown workspace dependency ${alias ?? name} in ${manifest} (${field})`);
        }
      }
    }
  }
  return edges;
}

export async function extractDependencyEvidence(root) {
  root = await realpath(root);
  const configs = Object.fromEntries(workspaces.map((workspace) => {
    const path = `${workspace}/tsconfig.json`;
    return [workspace, { path, options: readTsconfig(root, path).options }];
  }));
  const manifests = Object.fromEntries(await Promise.all(workspaces.map(async (workspace) =>
    [workspace, await readManifest(root, workspace)])));
  const files = Object.fromEntries(await Promise.all(workspaces.map(async (workspace) =>
    [workspace, await sourceFiles(root, workspace)])));
  if (!Object.values(files).some((workspaceFiles) => workspaceFiles.length)) {
    throw new Error('Dependency analysis found no first-party sources');
  }

  const names = new Map(workspaces.map((workspace) => [manifests[workspace].name, workspace]));
  if (names.size !== workspaces.length) throw new Error('Workspace package names must be unique');
  const namespaces = [...names.keys()].filter((name) => name.startsWith('@')).map((name) => name.split('/')[0] + '/');
  const publicDatabasePackage = manifests.database.name;
  const publicDatabaseFile = databaseEntry(root, manifests.database, files.database);
  // The exact public export can point to unbuilt output. Resolve it to the emitting input.
  // Workspace package subpaths also need evidence when they bypass published exports.
  const aliases = {
    [`${publicDatabasePackage}$`]: publicDatabaseFile,
    ...Object.fromEntries([...names].map(([name, workspace]) => [name, join(root, workspace)])),
  };
  const sourceEdges = [];
  const scopeLimits = [];
  const errors = [];
  for (const fromWorkspace of workspaces) {
    if (!files[fromWorkspace].length) continue;
    const { path, options } = configs[fromWorkspace];
    const moduleGraph = await cruiseWorkspace({ root, tsconfig: path, files: files[fromWorkspace], aliases });
    const firstParty = (specifier) => relativeImport.test(specifier) || specifier.startsWith('#') ||
      names.has(specifier) || namespaces.some((namespace) => specifier.startsWith(namespace)) ||
      [...names.keys()].some((name) => specifier.startsWith(name + '/')) ||
      matchesAlias(specifier, Object.keys(options.paths ?? {}));
    for (const fromFile of files[fromWorkspace]) {
      const dependencies = moduleGraph.get(fromFile);
      if (!Array.isArray(dependencies)) throw new Error(`dependency-cruiser omitted source file ${fromFile}`);
      const { imports, limits } = inspectImports(fromFile, await readFile(join(root, fromFile), 'utf8'));
      scopeLimits.push(...limits);
      const grouped = Map.groupBy(dependencies, (dependency) => dependency.module);
      const specifiers = [...new Set([...imports.keys(), ...grouped.keys()])].sort();
      for (const specifier of specifiers) {
        const candidates = grouped.get(specifier) ?? [];
        const recognized = new Set();
        for (const dependency of candidates) {
          if (dependency.coreModule || dependency.couldNotResolve || !dependency.resolved) continue;
          const toFile = toPosix(relative(root, resolve(root, dependency.resolved)));
          const toWorkspace = toFile.split('/')[0];
          if (isAbsolute(toFile) || isExcluded(toFile) || !workspaces.includes(toWorkspace)) continue;
          if (recognized.has(toFile)) continue;
          recognized.add(toFile);
          sourceEdges.push({ fromFile, specifier, toFile, fromWorkspace, toWorkspace });
        }
        if (!recognized.size && firstParty(specifier)) {
          const location = imports.has(specifier) ? `${fromFile}:${imports.get(specifier)}` : fromFile;
          errors.push(`${location}: unresolved or unsupported first-party import ${JSON.stringify(specifier)}`);
        }
      }
    }
  }
  if (errors.length) throw new Error(`ARCH-DEP-001\n${errors.join('\n')}`);
  return { sourceEdges, manifestEdges: extractManifestEdges(manifests, names), scopeLimits, publicDatabasePackage };
}
