import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { readAlloyReceipt, readModelCommands, runAlloyCli, verifyAlloyCommandList } from './formal.mjs';

const boundary = { id: 'observedBoundary', type: 'check', result: 'UNSAT' };
const witness = {
  id: 'observedWitness',
  type: 'run',
  result: 'SAT',
  relations: { source: [['Backend$0', 'Database$0']], manifest: [], runtime: [] },
};

function receipt(id, command) {
  return JSON.stringify({ commands: { [id]: { name: id, ...command } } });
}

const sat = receipt(witness.id, { type: 'run', solution: [
  { instances: [{ values: { Graph$0: witness.relations } }] },
] });
const unsat = receipt(boundary.id, { type: 'check' });

test('reads recognized SAT and UNSAT Alloy 6.2.0 results', () => {
  assert.deepEqual(readAlloyReceipt(sat, [witness]), [{
    commandId: witness.id, type: witness.type, result: 'SAT', relations: witness.relations,
  }]);
  assert.deepEqual(readAlloyReceipt(unsat, [boundary]), [{
    commandId: boundary.id, type: boundary.type, result: 'UNSAT',
  }]);
});

test('rejects invalid JSON, empty receipts and unexpected command coverage', () => {
  assert.throws(() => readAlloyReceipt('not JSON', [boundary]), /JSON/);
  for (const json of ['{}', '{"commands":{}}', '{"commands":[]}']) {
    assert.throws(() => readAlloyReceipt(json, [boundary]), /command/i);
  }
  const commands = JSON.parse(unsat).commands;
  const withExtraCommand = JSON.stringify({ commands: { ...commands, ...JSON.parse(sat).commands } });
  assert.throws(() => readAlloyReceipt(withExtraCommand, [boundary]), /observedWitness/);
});

test('rejects an absent command, mismatched command name, or mismatched type', () => {
  assert.throws(() => readAlloyReceipt(sat, [boundary]), /observedBoundary/);
  assert.throws(() => readAlloyReceipt(receipt(boundary.id, { name: 'other', type: 'check' }), [boundary]), /observedBoundary.*name/);
  assert.throws(() => readAlloyReceipt(receipt(boundary.id, { type: 'run' }), [boundary]), /observedBoundary.*type/);
});

test('rejects unexpected SAT or UNSAT and empty or malformed solutions', () => {
  assert.throws(() => readAlloyReceipt(sat, [{ ...witness, result: 'UNSAT' }]), /expected UNSAT.*SAT/);
  assert.throws(() => readAlloyReceipt(unsat, [{ ...boundary, result: 'SAT' }]), /expected SAT.*UNSAT/);
  for (const solution of [null, [], [{}], [{ instances: [] }]]) {
    const malformed = receipt(witness.id, { type: 'run', solution });
    assert.throws(() => readAlloyReceipt(malformed, [witness]), /observedWitness.*solution|observedWitness.*instance/);
  }
});

test('rejects malformed, missing, or unexpected witness tuples', () => {
  for (const source of [null, [], [['Frontend$0', 'Database$0']], [
    ['Backend$0', 'Database$0'], ['Frontend$0', 'Database$0'],
  ]]) {
    const wrong = receipt(witness.id, { type: 'run', solution: [
      { instances: [{ values: { Graph$0: { ...witness.relations, source } } }] },
    ] });
    assert.throws(() => readAlloyReceipt(wrong, [witness]), /observedWitness.*source/);
  }
});

test('discovers named model declarations while skipping comments', () => {
  assert.deepEqual(readModelCommands(`
    // ignored: check Wrong
    /* ignoredToo: run Wrong */
    legalTopology: run legal for exactly 4 Workspace
    -- ignoredAgain: check Wrong
    legalWorkspaceBoundary: check BaselineBoundary
  `), [{ id: 'legalTopology', type: 'run' }, { id: 'legalWorkspaceBoundary', type: 'check' }]);
});

test('rejects repeated same-line model command labels in the source inventory', () => {
  assert.throws(() => readModelCommands(`
    pred legal {}
    assert ObservedBoundary { legal }
    starter: run legal starter: run legal
    observedBoundary: check ObservedBoundary
  `), /duplicate.*starter/i);
});

test('rejects duplicate labels in the Alloy command list even outside the selected subset', () => {
  // Alloy emits both rows when a command label immediately follows an assertion's closing brace.
  const list = ['0 . Check starter', '1 . Run starter', '2 . Check observedBoundary'].join('\n');
  assert.throws(() => verifyAlloyCommandList(list, [boundary], 'observed*'), /duplicate.*starter/i);
});

test('requires exact coverage from the authoritative Alloy command list', () => {
  const selected = '0 . Run starter\n1 . Check observedBoundary\n';
  assert.doesNotThrow(() => verifyAlloyCommandList(selected, [boundary], 'observed*'));
  const extra = selected + '2 . Run observedUnexpected\n';
  assert.throws(() => verifyAlloyCommandList(extra, [boundary], 'observed*'), /unexpected.*observedUnexpected/i);
  assert.throws(() => verifyAlloyCommandList('0 . Run starter\n', [boundary], 'observed*'), /missing.*observedBoundary/i);
  assert.throws(() => verifyAlloyCommandList(selected.replace('Check', 'Run'), [boundary], 'observed*'), /observedBoundary.*unexpected type/i);
  assert.throws(() => verifyAlloyCommandList('unexpected CLI output', [boundary], 'observed*'), /invalid.*command list/i);
});

test('rejects a solver process that exits unsuccessfully even with a valid-looking receipt', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'architecture-alloy-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, 'receipt.json'), unsat);
  await assert.rejects(
    runAlloyCli({
      executable: process.execPath, args: ['-e', 'process.exit(7)'],
      outputDir: dir, commands: [boundary], timeout: 5000,
    }),
    /Alloy CLI.*7/,
  );
});

test('rejects a solver timeout before reading a receipt', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'architecture-alloy-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, 'receipt.json'), unsat);
  await assert.rejects(
    runAlloyCli({
      executable: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'],
      outputDir: dir, commands: [boundary], timeout: 100,
    }),
    /Alloy CLI.*timed out/,
  );
});

test('rejects a timed-out solver even when SIGTERM would make it exit successfully', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'architecture-alloy-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const ready = join(dir, 'ready');
  await writeFile(join(dir, 'receipt.json'), unsat);
  await assert.rejects(runAlloyCli({
    executable: process.execPath,
    args: ['-e', `
      process.on('SIGTERM', () => process.exit(0));
      require('node:fs').writeFileSync(process.argv[1], 'ready');
      setTimeout(() => {}, 5000);
    `, ready],
    outputDir: dir, commands: [boundary], timeout: 2000,
  }), /Alloy CLI.*timed out/);
  await access(ready);
});
