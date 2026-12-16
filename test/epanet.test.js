import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { makeEpanetInput } from '../core/epanet.js';
import { solveHydraulics } from '../core/hydraulics.js';

const fixture = new URL('../examples/cooling-water.json', import.meta.url);
const load = () => JSON.parse(readFileSync(fixture, 'utf8'));

// OpenWaterAnalytics/EPANET 2.2.0 report, 6 decimals. See docs/epanet-comparison.md.
const referenceHeads = { J1: 45.979187, J2: 45.972946, J3: 45.964489, J4: 45.959496, J5: 45.909012, J6: 45.957451, J7: 45.882595 };
const referenceFlows = { P1: 3.5, P2: 3.5, P3: 3.5, P4: 1.5, P5: 2.0, P6: 2.0 };

function check(actual, expected, tolerance, location) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${location}: ${actual} vs ${expected} ± ${tolerance}`);
}

test('export converts SI properties, K, fixed head, kinematic viscosity and L/s demands', () => {
  const model = load();
  const inp = makeEpanetInput(model);
  assert.match(inp, /^UNITS LPS$/m);
  assert.match(inp, /^HEADLOSS D-W$/m);
  assert.match(inp, /^DEMAND MODEL DDA$/m);
  assert.match(inp, /^J5 1.4 1.5$/m);
  assert.match(inp, /^J7 1.4 2$/m);
  const source = inp.match(/^J1 ([\d.]+)$/m);
  check(Number(source[1]), 450000 / (998 * 9.80665), 1e-12, 'reservoir head (m)');
  const fields = inp.match(/^P4 J4 J5 (.+)$/m)[1].split(' ');
  assert.equal(fields[4], 'OPEN');
  [1.6, 52.48, 0.045, 1.3].forEach((x, i) => check(Number(fields[i]), x, 1e-12, 'pipe field'));
  const viscosity = inp.match(/^VISCOSITY ([\d.]+)$/m);
  check(Number(viscosity[1]), (0.001002 / 998) / (1.1e-5 * 0.3048 ** 2), 1e-12, 'viscosity multiplier');
});

test('export preserves arbitrary IDs as single-line ASCII mapping comments and distinct aliases', () => {
  const model = load();
  const first = 'Branch [END]; café + "quoted"';
  const second = first.toLowerCase();
  const rename = new Map([['N01', first], ['N02', second]]);
  for (const node of model.nodes) node.id = rename.get(node.id) ?? node.id;
  for (const member of model.members) {
    member.from = rename.get(member.from) ?? member.from;
    member.to = rename.get(member.to) ?? member.to;
  }
  model.hydraulics.sourceNode = first;
  const inp = makeEpanetInput(model);
  assert.ok(!/[^\x20-\x7e\n]/u.test(inp));
  for (const [index, id] of [first, second].entries()) {
    const comment = inp.split('\n').find(line => line.startsWith(`; NODE J${index + 1} `));
    assert.equal(JSON.parse(comment.slice(comment.indexOf('"'))), id);
    assert.ok(!comment.slice(1).includes(';'));
  }
  assert.match(inp, /^P1 J1 J2 /m);
});

test('export reports an unsupported reservoir-local withdrawal', () => {
  const model = load();
  model.hydraulics.demands.push({ node: model.hydraulics.sourceNode, flow: 0.002 });
  assert.throws(() => makeEpanetInput(model), /withdrawal at the source/);
});

test('cooling-water heads and signed flows match every EPANET 2.2 reference location', () => {
  const result = solveHydraulics(load());
  assert.equal(result.nodes.length, Object.keys(referenceHeads).length);
  assert.equal(result.members.length, Object.keys(referenceFlows).length);
  for (const [i, node] of result.nodes.entries()) check(node.hydraulicHead, referenceHeads['J' + (i + 1)], 0.0002, node.id + ' (m)');
  for (const [i, edge] of result.members.entries()) check(edge.flow * 1000, referenceFlows['P' + (i + 1)], 1e-6, edge.id + ' (L/s)');
});

test('regenerate reference output with an external EPANET 2.2 run', { skip: !process.env.EPANET_BIN }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'pipe-epanet-'));
  try {
    writeFileSync(join(dir, 'network.inp'), makeEpanetInput(load()));
    const run = spawnSync(resolve(process.env.EPANET_BIN), ['network.inp', 'network.rpt'], { encoding: 'utf8', cwd: dir, timeout: 30000 });
    assert.ifError(run.error);
    assert.equal(run.status, 0, run.stdout + run.stderr);
    const report = readFileSync(join(dir, 'network.rpt'), 'utf8');
    assert.doesNotMatch(report, /\b(?:warning|error)\b/i);
    const matches = [...report.matchAll(/^\s*([JP]\d+)\s+(-?\d+\.\d+)(?: +Reservoir)?\s*$/gm)];
    assert.deepEqual(new Set(matches.map(row => row[1])), new Set([...Object.keys(referenceHeads), ...Object.keys(referenceFlows)]));
    for (const [, id, value] of matches) {
      const expected = referenceHeads[id] ?? referenceFlows[id];
      check(Number(value), expected, 0.00001, id);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
