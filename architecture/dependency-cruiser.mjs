import { join } from 'node:path';
import { cruise } from 'dependency-cruiser';

export async function cruiseWorkspace({ root, tsconfig, files, aliases }) {
  const result = await cruise(files, {
    baseDir: root,
    tsConfig: { fileName: join(root, tsconfig) },
    tsPreCompilationDeps: true,
    detectJSDocImports: true,
    outputType: 'json',
    // Every in-scope file is an explicit input. Each workspace uses its own config.
    doNotFollow: { path: '.' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['types', 'import', 'require', 'node', 'default'],
      alias: aliases,
    },
  });
  const output = JSON.parse(result.output);
  if (output.summary?.advisedExitCode !== 0 || !Array.isArray(output.modules)) {
    throw new Error('dependency-cruiser failed to produce a resolved module graph');
  }
  return new Map(output.modules.map((module) => [module.source, module.dependencies]));
}
