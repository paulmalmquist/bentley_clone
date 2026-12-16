// Red-team regressions: hazards a reviewer could miss in a correct-looking result table.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { solveFrame } from '../core/frame.js';
import { solveHydraulics } from '../core/hydraulics.js';
import { makeReport } from '../core/report.js';
import { rng } from './fuzz-model.js';

const example = name => JSON.parse(readFileSync(new URL('../examples/' + name + '.json', import.meta.url), 'utf8'));
const FIXED = [true, true, true, true, true, true], FREE = FIXED.map(() => false);

test('an overloaded cantilever is flagged as outside small-displacement theory', () => {
  const model = example('cantilever');
  model.cases[0].nodalLoads[0].force = [0, 0, -2e5];
  const result = solveFrame(model, model.cases[0].id);
  assert.ok(Math.abs(result.nodes[1].rotation[1]) > 1, 'tip rotation exceeds 1 rad in a linear solution');
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /Large movement.*Small-displacement linear theory/);
  assert.match(makeReport(model, model.cases[0].id, result, null), /<h3>Advisories<\/h3>/);
});

test('bundled examples produce no structural advisories', () => {
  for (const name of ['cantilever', 'cooling-water', 'support-movement']) {
    const model = example(name);
    for (const c of model.cases) assert.deepEqual(solveFrame(model, c.id).warnings, [], name + ' ' + c.id);
  }
});

test('a resting support that would need to pull the pipe down is reported', () => {
  // Anchor A, rest support B, free overhang C pushed upward: B must hold the pipe down.
  const model = {
    schemaVersion: 1, name: 'Uplift',
    nodes: [
      { id: 'A', x: 0, y: 0, z: 0, restraints: FIXED.slice() },
      { id: 'B', x: 3, y: 0, z: 0, restraints: [false, false, true, false, false, false] },
      { id: 'C', x: 6, y: 0, z: 0, restraints: FREE.slice() },
    ],
    sections: [{ id: 'S', outerDiameter: 0.1143, wallThickness: 0.00602, youngModulus: 2e11, poissonRatio: 0.3, density: 7850, thermalExpansion: 1.2e-5 }],
    members: [{ id: 'AB', from: 'A', to: 'B', section: 'S' }, { id: 'BC', from: 'B', to: 'C', section: 'S' }],
    cases: [{ id: 'UP', name: 'Uplift at tip', gravity: [0, 0, -9.80665], fluidDensity: 0, deltaTemperature: 0, pressure: 0,
      nodalLoads: [{ node: 'C', force: [0, 0, 1500], moment: [0, 0, 0] }] }],
  };
  const result = solveFrame(model, 'UP');
  assert.ok(result.nodes[1].reactionForce[2] < 0);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /Support B pulls the pipe down/);
});

test('longitudinal pressure stress follows P·d²/(D²−d²) and is about half the hoop stress', () => {
  const model = example('cantilever');
  model.cases[0].pressure = 2e6;
  const [m] = solveFrame(model, model.cases[0].id).members;
  const { outerDiameter: D, wallThickness: t } = model.sections[0];
  const d = D - 2 * t;
  assert.ok(Math.abs(m.longitudinalPressureStress - 2e6 * d * d / (D * D - d * d)) < 1e-6);
  assert.ok(Math.abs(m.longitudinalPressureStress / m.hoopStress - 0.5) < 0.05);
  // Pressure still does not enter reactions: the nominal estimate is reported, not applied.
  const zero = example('cantilever');
  assert.deepEqual(solveFrame(zero, zero.cases[0].id).nodes, solveFrame(model, model.cases[0].id).nodes);
});

function randomTree(seed) {
  const r = rng(seed);
  const count = 3 + Math.floor(r() * 30);
  const nodes = [{ id: 'S', x: 0, y: 0, z: 10 * r(), restraints: FIXED.slice() }];
  const members = [];
  for (let i = 1; i < count; i++) {
    const p = nodes[Math.floor(r() * nodes.length)];
    const node = { id: 'J' + i, x: p.x + 1 + 20 * r(), y: p.y + 20 * (r() - 0.5), z: p.z + 4 * (r() - 0.5), restraints: FIXED.slice() };
    nodes.push(node);
    members.push({ id: 'P' + i, from: r() < 0.5 ? p.id : node.id, to: '', section: r() < 0.5 ? 'A' : 'B' });
    members.at(-1).to = members.at(-1).from === p.id ? node.id : p.id;
  }
  return {
    schemaVersion: 1, name: 'Tree ' + seed, nodes, members,
    sections: [
      { id: 'A', outerDiameter: 0.1143, wallThickness: 0.00602, youngModulus: 2e11, poissonRatio: 0.3, density: 7850, thermalExpansion: 1.2e-5 },
      { id: 'B', outerDiameter: 0.0603, wallThickness: 0.00391, youngModulus: 2e11, poissonRatio: 0.3, density: 7850, thermalExpansion: 1.2e-5 },
    ],
    cases: [{ id: 'C', name: 'c', gravity: [0, 0, -9.81], fluidDensity: 0, deltaTemperature: 0, pressure: 0, nodalLoads: [] }],
    hydraulics: {
      sourceNode: 'S', sourcePressure: 4e5, density: 998, dynamicViscosity: 1e-3, roughness: 4.5e-5,
      demands: nodes.slice(1).filter(() => r() < 0.6).map(n => ({ node: n.id, flow: 2e-3 * r() })),
      minorLosses: members.filter(() => r() < 0.3).map(m => ({ member: m.id, k: 2 * r() })),
    },
  };
}

test('random trees conserve mass at every node and close the energy balance on every path', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const model = randomTree(seed);
    const result = solveHydraulics(model);
    const demand = new Map(model.hydraulics.demands.map(d => [d.node, d.flow]));
    const net = new Map(model.nodes.map(n => [n.id, 0]));
    const flows = new Map(result.members.map(m => [m.id, m]));
    for (const m of model.members) {
      const q = flows.get(m.id).flow;
      net.set(m.from, net.get(m.from) - q);
      net.set(m.to, net.get(m.to) + q);
    }
    for (const n of model.nodes.slice(1)) {
      assert.ok(Math.abs(net.get(n.id) - (demand.get(n.id) ?? 0)) < 1e-12, `seed ${seed} continuity at ${n.id}`);
    }
    assert.ok(Math.abs(result.sourceFlow - [...demand.values()].reduce((a, b) => a + b, 0)) < 1e-12);
    // Energy: along every pipe, upstream head minus downstream head equals the loss in the flow direction.
    const head = new Map(result.nodes.map(n => [n.id, n.hydraulicHead]));
    for (const m of model.members) {
      const p = flows.get(m.id);
      const drop = head.get(m.from) - head.get(m.to);
      assert.ok(Math.abs(drop - Math.sign(p.flow) * p.headLoss) < 1e-9, `seed ${seed} energy on ${m.id}`);
    }
  }
});

test('Swamee–Jain friction stays within 3.5% of iterated Colebrook–White over the turbulent range', () => {
  // Documents the accuracy bound of the explicit approximation the solver uses.
  const colebrook = (Re, e) => { let f = 0.02; for (let i = 0; i < 200; i++) f = (-2 * Math.log10(e / 3.7 + 2.51 / (Re * Math.sqrt(f)))) ** -2; return f; };
  for (const e of [1e-6, 1e-4, 1e-3, 1e-2, 0.05]) {
    for (const Re of [4e3, 1e4, 1e5, 1e6, 1e8]) {
      const model = randomTree(1);
      const pipe = model.members[0];
      const sec = model.sections.find(s => s.id === pipe.section);
      const d = sec.outerDiameter - 2 * sec.wallThickness;
      model.hydraulics.demands = [{ node: pipe.from === 'S' ? pipe.to : pipe.from, flow: Re * model.hydraulics.dynamicViscosity * Math.PI * d / (4 * model.hydraulics.density) }];
      model.hydraulics.roughness = e * d;
      model.hydraulics.minorLosses = [];
      const row = solveHydraulics(model).members.find(m => m.id === pipe.id);
      if (row.regime !== 'turbulent') continue;
      const dev = row.frictionFactor / colebrook(row.reynolds, e) - 1;
      assert.ok(Math.abs(dev) < 0.035, `Re ${Re} e/D ${e}: ${dev}`);
    }
  }
});
