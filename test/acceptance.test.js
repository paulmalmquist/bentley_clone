import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { solveFrame } from '../core/frame.js';

function referenceModel() {
  return JSON.parse(readFileSync(new URL('../examples/cantilever.json', import.meta.url), 'utf8'));
}

// Absolute floors carry the units of each quantity. They also bound zero components.
function close(actual, expected, absTolerance) {
  const limit = absTolerance + 1e-8 * Math.abs(expected);
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= limit,
    `expected ${expected} ± ${limit}, got ${actual}`);
}

function vectorClose(actual, expected, absoluteTolerance) {
  assert.equal(actual.length, 3);
  expected.forEach((value, i) => close(actual[i], value, absoluteTolerance));
}

test('bundled 2 m cantilever reproduces hand-calculated tip deflection, anchor load and fiber stress', () => {
  const result = solveFrame(referenceModel(), 'TIP');
  const anchor = result.nodes.find(n => n.id === 'A');
  const tip = result.nodes.find(n => n.id === 'B');
  vectorClose(tip.translation, [0, 0, -0.00789835522565], 1e-11);
  vectorClose(anchor.reactionForce, [0, 0, 1000], 1e-7);
  vectorClose(anchor.reactionMoment, [0, -2000, 0], 1e-7);
  close(result.members[0].maxBendingStress, 59237664.1924, 1e-3);
});

const globalBasis = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
// Columns of a proper rotation. All three global axes contribute to every local axis.
const rotatedBasis = [[2/3, 2/3, 1/3], [-2/3, 1/3, 2/3], [1/3, -2/3, 2/3]];
const scale = (v, k) => v.map(value => k * value);
const sum = (v, w) => v.map((value, i) => value + w[i]);
const coordinates = ([x, y, z]) => ({ x, y, z });

for (const [orientation, basis] of [['axis-aligned', globalBasis], ['oblique', rotatedBasis]]) {
  test(`right-angle cantilever in ${orientation} coordinates reproduces bending and torsional compliance`, () => {
    const model = referenceModel();
    const [u, v, normal] = basis;
    const lengthAB = 2;
    const lengthBC = 1.5;
    const force = 1000;
    const B = scale(u, lengthAB);
    const C = sum(B, scale(v, lengthBC));
    Object.assign(model.nodes[1], coordinates(B));
    model.nodes.push({ id: 'C', ...coordinates(C), restraints: Array(6).fill(false) });
    model.members.push({ id: 'BC', from: 'B', to: 'C', section: 'TUBE' });
    model.cases[0].nodalLoads = [{ node: 'C', force: scale(normal, -force), moment: [0, 0, 0] }];

    const result = solveFrame(model, 'TIP');
    const anchor = result.nodes.find(n => n.id === 'A');
    const tip = result.nodes.find(n => n.id === 'C');
    const first = result.members.find(m => m.id === 'AB');
    const second = result.members.find(m => m.id === 'BC');

    // Independent strain energy derivative for two rigidly joined straight tubes.
    const I = Math.PI * (0.1 ** 4 - 0.09 ** 4) / 64;
    const E = 200e9;
    const G = E / (2 * (1 + 0.3));
    const J = 2 * I;
    const deflection = force * ((lengthAB ** 3 + lengthBC ** 3) / (3 * E * I) + lengthAB * lengthBC ** 2 / (G * J));
    vectorClose(tip.translation, scale(normal, -deflection), 1e-11);
    vectorClose(anchor.reactionForce, scale(normal, force), 1e-7);
    vectorClose(anchor.reactionMoment, sum(scale(u, force * lengthBC), scale(v, -force * lengthAB)), 1e-7);
    close(Math.abs(first.localEndForces[3]), force * lengthBC, 1e-7);
    close(second.localEndForces[3], 0, 1e-7);
    close(first.maxBendingStress, force * lengthAB * 0.05 / I, 1e-3);
    close(second.maxBendingStress, force * lengthBC * 0.05 / I, 1e-3);
  });
}
