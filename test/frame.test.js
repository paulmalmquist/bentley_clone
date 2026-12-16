import test from 'node:test';
import assert from 'node:assert/strict';
import { solveFrame } from '../core/frame.js';

const L = 3;
const section = {
  id: 'S', outerDiameter: 0.1, wallThickness: 0.004, youngModulus: 200e9,
  poissonRatio: 0.3, density: 7800, thermalExpansion: 12e-6,
};
const { outerDiameter: od, wallThickness: wall, youngModulus: E } = section;
const bore = od - 2 * wall;
const area = Math.PI / 4 * (od ** 2 - bore ** 2);
const I = Math.PI / 64 * (od ** 4 - bore ** 4);
const G = E / (2 * (1 + section.poissonRatio));
const fixed = [true, true, true, true, true, true];
const free = fixed.map(() => false);
function beam(overrides = {}) {
  return {
    schemaVersion: 1, name: 'Single span',
    nodes: [
      { id: 'A', x: 0, y: 0, z: 0, restraints: fixed.slice() },
      { id: 'B', x: L, y: 0, z: 0, restraints: free.slice() },
    ],
    sections: [{ ...section }], members: [{ id: 'AB', from: 'A', to: 'B', section: 'S' }],
    cases: [{
      id: 'TEST', name: 'Test load', gravity: [0, 0, 0], deltaTemperature: 0, fluidDensity: 0,
      pressure: 0, nodalLoads: [], ...overrides,
    }],
  };
}
function close(actual, expected, abs = 1e-10) {
  assert.ok(Math.abs(actual - expected) <= Math.max(abs, Math.abs(expected) * 1e-9),
    'expected ' + actual + ' to match ' + expected);
}

test('tip force recovers signed deflection, moments and biaxial bending stress', () => {
  const force = [4200, -800, 600];
  const result = solveFrame(beam({ nodalLoads: [{ node: 'B', force, moment: [0, 0, 0] }] }), 'TEST');
  const [a, b] = result.nodes, [m] = result.members;
  close(b.translation[0], force[0] * L / (E * area));
  for (const i of [1, 2]) close(b.translation[i], force[i] * L ** 3 / (3 * E * I));
  close(b.rotation[1], -force[2] * L ** 2 / (2 * E * I));
  close(b.rotation[2], force[1] * L ** 2 / (2 * E * I));
  force.forEach((f, i) => close(a.reactionForce[i], -f));
  close(a.reactionMoment[1], L * force[2]);
  close(a.reactionMoment[2], -L * force[1]);
  close(m.maxBendingStress, Math.hypot(force[1], force[2]) * L * od / (2 * I));
  close(m.maxBendingStation, 0);
  close(m.axialStressFrom, force[0] / area);
  close(m.axialStressTo, force[0] / area);
});

test('torsion and local axis transform for a vertical member', () => {
  const torque = 480;
  const model = beam({ nodalLoads: [{ node: 'B', force: [128, 0, 0], moment: [0, 0, torque] }] });
  Object.assign(model.nodes[1], { x: 0, z: L });
  const { nodes: [a, b], members: [m] } = solveFrame(model, 'TEST');
  close(m.maxTorsionalShear, torque * od / (4 * I));
  close(b.rotation[2], torque * L / (2 * G * I));
  close(b.translation[0], 128 * L ** 3 / (3 * E * I));
  close(a.reactionMoment[2], -torque);
  close(a.reactionMoment[1], -128 * L);
});

test('filled simply supported span finds interior peak for distributed loads on both bending axes', () => {
  const fluidDensity = 998, gravity = [0, 6, -8];
  const model = beam({ gravity, fluidDensity });
  model.nodes[0].restraints = [true, true, true, true, false, false];
  model.nodes[1].restraints = [false, true, true, false, false, false];
  const { nodes, members: [m] } = solveFrame(model, 'TEST');
  const mass = area * section.density + Math.PI * bore ** 2 * fluidDensity / 4;
  for (const n of nodes) {
    close(n.reactionForce[1], -mass * gravity[1] * L / 2);
    close(n.reactionForce[2], -mass * gravity[2] * L / 2);
  }
  close(m.maxBendingStation, 0.5);
  close(m.maxBendingMoment, mass * Math.hypot(...gravity) * L ** 2 / 8);
  for (const i of [4, 5, 10, 11]) close(m.localEndForces[i], 0);
});

test('cantilever under uniform body force matches exact end translation and slope', () => {
  const model = beam({ gravity: [0, 0, -9.81] });
  const q = -9.81 * area * section.density;
  const { nodes: [a, b] } = solveFrame(model, 'TEST');
  close(b.translation[2], q * L ** 4 / (8 * E * I));
  close(b.rotation[1], -q * L ** 3 / (6 * E * I));
  close(a.reactionMoment[1], q * L ** 2 / 2);
});

test('simply supported span with an applied couple finds an asymmetric interior peak', () => {
  const q = 9.81 * area * section.density;
  const couple = -q * L ** 2 / 16;
  const model = beam({ gravity: [0, -9.81, 0], nodalLoads: [{ node: 'B', force: [0, 0, 0], moment: [0, 0, couple] }] });
  model.nodes[0].restraints = [true, true, true, true, false, false];
  model.nodes[1].restraints = [false, true, true, false, false, false];
  const R = q * L / 2 + couple / L;
  const [m] = solveFrame(model, 'TEST').members;
  close(m.maxBendingStation, R / (q * L));
  close(m.maxBendingMoment, R ** 2 / (2 * q));
});

test('free and fully restrained thermal expansion and independent nominal hoop stress', () => {
  const model = beam({ deltaTemperature: 55, pressure: 400000 });
  const strain = section.thermalExpansion * 55;
  const freeResult = solveFrame(model, 'TEST');
  close(freeResult.nodes[1].translation[0], strain * L);
  close(freeResult.nodes[0].reactionForce[0], 0, 1e-6);
  close(freeResult.members[0].hoopStress, 400000 * bore / (2 * wall));
  model.nodes[1].restraints = fixed.slice();
  const restrained = solveFrame(model, 'TEST');
  close(restrained.nodes[1].translation[0], 0);
  close(restrained.nodes[0].reactionForce[0], E * area * strain);
  close(restrained.nodes[1].reactionForce[0], -E * area * strain);
  close(restrained.members[0].maxBendingStress, 0);
  close(restrained.members[0].axialStressFrom, -E * strain);
  close(restrained.members[0].axialStressTo, -E * strain);
});

test('subdividing a loaded span preserves the end response and anchor action', () => {
  const model = beam({ gravity: [1, 2, -8], deltaTemperature: -11 });
  const before = solveFrame(model, 'TEST');
  model.nodes.push({ id: 'C', x: L / 3, y: 0, z: 0, restraints: free.slice() });
  model.members[0].to = 'C';
  model.members.push({ id: 'CB', from: 'C', to: 'B', section: 'S' });
  const after = solveFrame(model, 'TEST');
  for (const i of [0, 1]) for (const key of ['translation', 'rotation', 'reactionForce', 'reactionMoment']) {
    before.nodes[i][key].forEach((v, j) => close(after.nodes[i][key][j], v));
  }
  close(after.members[0].maxBendingStress, before.members[0].maxBendingStress);
});

test('an unloaded free rotational mechanism is detected', () => {
  const model = beam();
  model.nodes[0].restraints[3] = false;
  assert.throws(() => solveFrame(model, 'TEST'), /[Uu]nstable|restraint/);
});

test('extreme loads cannot silently produce non-finite output', () => {
  const model = beam({ nodalLoads: [{ node: 'B', force: [0, 1e308, 0], moment: [0, 0, 0] }] });
  assert.throws(() => solveFrame(model, 'TEST'));
});

test('skew cantilever agrees with force decomposition in global axes', () => {
  const unit = [2 / 3, -1 / 3, 2 / 3];
  const force = [1500, -211, -610];
  const model = beam({ nodalLoads: [{ node: 'B', force, moment: [0, 0, 0] }] });
  const [x, y, z] = unit.map(v => L * v);
  Object.assign(model.nodes[1], { x, y, z });
  const [a, b] = solveFrame(model, 'TEST').nodes;
  const axial = force.reduce((f, v, i) => f + v * unit[i], 0);
  for (let i = 0; i < 3; i++) {
    const parallel = axial * unit[i];
    const perpendicular = force[i] - parallel;
    close(b.translation[i], parallel * L / (E * area) + perpendicular * L ** 3 / (3 * E * I));
    close(a.reactionForce[i], -force[i]);
    const j = (i + 1) % 3, k = (i + 2) % 3;
    close(a.reactionMoment[i], -L * (unit[j] * force[k] - unit[k] * force[j]));
  }
});

test('tip support spring shares load with the cantilever in force and moment equilibrium', () => {
  const zLoad = -900;
  const model = beam({ nodalLoads: [{ node: 'B', force: [0, 0, zLoad], moment: [0, 0, 0] }] });
  const groundK = 5e5;
  model.nodes[1].springs = [0, 0, groundK, 0, 0, 0];
  const [a, b] = solveFrame(model, 'TEST').nodes;
  const dz = zLoad / (groundK + 3 * E * I / L ** 3);
  close(b.translation[2], dz);
  close(b.reactionForce[2], -groundK * dz);
  close(a.reactionForce[2] + b.reactionForce[2] + zLoad, 0);
  close(a.reactionMoment[1], L * (zLoad + b.reactionForce[2]));
});

test('torsion and a rotational ground spring share a tip couple', () => {
  const mx = 240;
  const groundK = 3e5;
  const model = beam({ nodalLoads: [{ node: 'B', force: [0, 0, 0], moment: [mx, 0, 0] }] });
  model.nodes[1].springs = [0, 0, 0, groundK, 0, 0];
  const [a, b] = solveFrame(model, 'TEST').nodes;
  close(b.rotation[0], mx / (groundK + G * 2 * I / L));
  close(b.reactionMoment[0], -groundK * b.rotation[0]);
  close(a.reactionMoment[0] + b.reactionMoment[0] + mx, 0);
});

test('a translating and rotating anchor gives rigid-body motion for an unloaded free tip', () => {
  const translation = [0.002, -0.001, -0.003], rotation = [0.001, 0.002, 0.0005];
  const model = beam({ supportMotions: [{ node: 'A', translation, rotation }] });
  const { nodes: [a, b], members: [m] } = solveFrame(model, 'TEST');
  assert.deepEqual(a.translation, translation);
  assert.deepEqual(a.rotation, rotation);
  [translation[0], translation[1] + L * rotation[2], translation[2] - L * rotation[1]]
    .forEach((v, i) => close(b.translation[i], v));
  rotation.forEach((v, i) => close(b.rotation[i], v));
  for (const reaction of [...a.reactionForce, ...a.reactionMoment]) close(reaction, 0, 1e-7);
  close(m.maxBendingMoment, 0, 1e-8);
});

test('anchor settlement drives axial force in a tip spring and a restrained member', () => {
  const movement = 0.0005;
  const model = beam({ supportMotions: [{ node: 'A', translation: [movement, 0, 0], rotation: [0, 0, 0] }] });
  const axialK = E * area / L;
  const groundK = axialK / 2;
  model.nodes[1].springs = [groundK, 0, 0, 0, 0, 0];
  const [a, b] = solveFrame(model, 'TEST').nodes;
  close(b.translation[0], movement * axialK / (axialK + groundK));
  close(b.reactionForce[0], -groundK * b.translation[0]);
  close(a.reactionForce[0], -b.reactionForce[0]);
  model.nodes[1].restraints = fixed.slice();
  delete model.nodes[1].springs;
  const locked = solveFrame(model, 'TEST');
  close(locked.nodes[1].reactionForce[0], -movement * axialK);
  close(locked.members[0].axialStressFrom, -E * movement / L);
});

test('omitting springs and support motions reproduces explicitly zero inputs', () => {
  const model = beam({ gravity: [0, 0, -9.81] });
  const before = solveFrame(model, 'TEST');
  model.nodes[1].springs = [0, 0, 0, 0, 0, 0];
  model.cases[0].supportMotions = [{ node: 'A', translation: [0, 0, 0], rotation: [0, 0, 0] }];
  assert.deepEqual(solveFrame(model, 'TEST'), before);
});
