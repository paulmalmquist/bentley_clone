import { test } from 'node:test';
import assert from 'node:assert/strict';
import { solveHydraulics } from '../core/hydraulics.js';

const g = 9.80665;
const bore = 0.10;
const area = Math.PI * bore ** 2 / 4;

function node(id, x, z = 0) {
  return { id, x, y: 0, z, restraints: [true, true, true, true, true, true] };
}

function member(id, from, to) {
  return { id, from, to, section: 'pipe' };
}

function fixture() {
  return {
    schemaVersion: 1, name: 'Hydraulic benchmark',
    nodes: [node('S', 0), node('D', 12)],
    sections: [{
      id: 'pipe', outerDiameter: 0.11, wallThickness: 0.005, youngModulus: 2e11,
      poissonRatio: 0.3, density: 7850, thermalExpansion: 12e-6
    }],
    members: [member('M', 'S', 'D')],
    cases: [{ id: 'W', name: 'Self weight', gravity: [0, 0, -g], fluidDensity: 1000, deltaTemperature: 0, pressure: 0, nodalLoads: [] }],
    hydraulics: {
      sourceNode: 'S', sourcePressure: 3e5, density: 1000, dynamicViscosity: 1e-3,
      roughness: 0, demands: [{ node: 'D', flow: 1e-4 }], minorLosses: []
    }
  };
}

function close(actual, expected, relativeTolerance = 1e-10) {
  const tolerance = Math.max(1e-12, relativeTolerance * Math.abs(expected));
  assert.ok(Math.abs(actual - expected) <= tolerance, `Expected ${expected} ± ${tolerance}, got ${actual}`);
}

test('laminar straight pipe matches Hagen–Poiseuille without using a friction factor in the oracle', () => {
  const model = fixture();
  const { nodes, members, sourceFlow } = solveHydraulics(model);
  const q = model.hydraulics.demands[0].flow;
  const deltaP = 128 * 0.001 * 12 * q / (Math.PI * bore ** 4);
  close(300000 - nodes[1].pressure, deltaP);
  close(members[0].headLoss, deltaP / (1000 * g));
  close(nodes[1].hydraulicHead, nodes[1].pressure / (1000 * g));
  close(sourceFlow, q);
  assert.equal(members[0].regime, 'laminar');
});

test('branch continuity, reversed member orientation, loss accumulation and node ordering', () => {
  const model = fixture();
  model.nodes = [node('A', 24, 3), node('B', 12, -2), node('S', 0), node('J', 12)];
  model.members = [member('Aleg', 'A', 'J'), member('trunk', 'J', 'S'), member('Bleg', 'J', 'B')];
  model.hydraulics.demands = [{ node: 'A', flow: 2e-5 }, { node: 'B', flow: 3e-5 }, { node: 'J', flow: 1e-5 }];
  const result = solveHydraulics(model);
  assert.deepEqual(result.nodes.map(n => n.id), ['A', 'B', 'S', 'J']);
  const [a, trunk, b] = result.members;
  close(trunk.flow, -6e-5);
  close(trunk.velocity, -6e-5 / area);
  close(a.flow, -2e-5);
  close(b.flow, 3e-5);
  const pressureLoss = (length, q) => 128 * 0.001 * length * q / (Math.PI * bore ** 4);
  close(result.nodes[0].pressure, 300000 - 1000 * g * 3 - pressureLoss(12, 6e-5) - pressureLoss(Math.hypot(12, 3), 2e-5));
  close(result.nodes[1].pressure, 300000 + 1000 * g * 2 - pressureLoss(12, 6e-5) - pressureLoss(2, 3e-5));
});

test('zero-demand dead end rises hydrostatically and signals a negative gauge prediction', () => {
  const model = fixture();
  model.nodes[1].z = 32;
  model.hydraulics.demands = [];
  const result = solveHydraulics(model);
  close(result.nodes[1].pressure, 300000 - 1000 * g * 32);
  assert.equal(result.members[0].regime, 'stagnant');
  assert.equal(result.members[0].headLoss, 0);
  assert.ok(result.warnings.some(message => /negative gauge/.test(message)));
});

test('turbulent rough pipe near Colebrook reference and K contributes the velocity-head term', () => {
  const model = fixture();
  model.hydraulics.demands[0].flow = area; // 1 m/s, Re 100,000
  model.hydraulics.roughness = 0.0001; // relative roughness 0.001
  model.hydraulics.minorLosses = [{ member: 'M', k: 2 }];
  const { members: [edge], nodes } = solveHydraulics(model);
  // Colebrook–White at Re=1e5, epsilon/D=0.001. The implementation uses Swamee–Jain.
  close(edge.frictionFactor, 0.0221745359445151, 0.009);
  close(edge.reynolds, 100000);
  assert.equal(edge.regime, 'turbulent');
  close(edge.minorHeadLoss, 2 / (2 * g));
  close(300000 - nodes[1].pressure, (edge.frictionFactor * 120 + 2) * 500);
});

test('transition factor is continuous near each endpoint and exposes the approximation', () => {
  const factorAt = reynolds => {
    const model = fixture();
    model.hydraulics.demands[0].flow = reynolds * 0.001 * area / (1000 * bore);
    return solveHydraulics(model);
  };
  const low = factorAt(1999.999).members[0];
  const mid = factorAt(3000);
  const high = factorAt(4000.001).members[0];
  close(mid.members[0].frictionFactor, (low.frictionFactor + high.frictionFactor) / 2, 1e-6);
  close(factorAt(2000.001).members[0].frictionFactor, low.frictionFactor, 1e-6);
  close(factorAt(3999.999).members[0].frictionFactor, high.frictionFactor, 1e-6);
  assert.equal(mid.members[0].regime, 'transitional');
  assert.ok(mid.warnings.some(warning => warning.includes('M')));
});

test('tree restrictions reject cycles and disconnected pipes', () => {
  const model = fixture();
  model.nodes.push(node('T', 6, 5));
  model.members.push(member('MT', 'D', 'T'), member('MS', 'T', 'S'));
  assert.throws(() => solveHydraulics(model), /loop|tree|cycle/i);
  model.nodes.push(node('U', 7, 5));
  model.members = [model.members[0], member('isolated', 'U', 'T')];
  assert.throws(() => solveHydraulics(model), /connected|separate/i);
});

test('validation rejects duplicate/unknown references, negative withdrawals, invalid properties and overflow', () => {
  const badInputs = [
    data => data.demands.push({ node: 'D', flow: 1 }),
    data => data.demands.push({ node: 'unknown', flow: 1 }),
    data => data.demands[0].flow = -1,
    data => data.minorLosses.push({ member: 'unknown', k: 1 }),
    data => data.minorLosses.push({ member: 'M', k: -1 }),
    data => data.minorLosses.push({ member: 'M', k: 1 }, { member: 'M', k: 1 }),
    data => data.sourceNode = 'unknown',
    data => data.density = 0,
    data => data.dynamicViscosity = 0,
    data => data.roughness = -1,
    data => data.roughness = 1,
    data => data.sourcePressure = NaN,
    data => data.demands[0].flow = 1e308
  ];
  for (const mutate of badInputs) {
    const model = fixture();
    mutate(model.hydraulics);
    assert.throws(() => solveHydraulics(model));
  }
});

test('source-node withdrawal adds to supply and leaves downstream demand unchanged', () => {
  const model = fixture();
  model.hydraulics.demands.push({ node: 'S', flow: 0.002 });
  const result = solveHydraulics(model);
  close(result.sourceFlow, 0.0021);
  close(result.members[0].flow, 0.0001);
});
