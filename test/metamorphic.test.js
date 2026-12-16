// Red-team metamorphic tests: properties that must hold for any correct linear frame
// solver, checked on seeded random 3D pipe frames rather than on hand-picked cases.
import test from 'node:test';
import assert from 'node:assert/strict';
import { solveFrame } from '../core/frame.js';
import { randomFrame } from './fuzz-model.js';

const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);
const clone = structuredClone;
const scaleOf = rows => Math.max(1e-12, ...rows.flatMap(r => r.map(Math.abs)));

function near(actual, expected, scale, rel = 1e-8, what = '') {
  const err = Math.abs(actual - expected);
  assert.ok(err <= rel * scale + 1e-12, `${what}: ${actual} vs ${expected} (scale ${scale})`);
}

function compareNodes(a, b, rel = 1e-8, map = v => v) {
  const uScale = scaleOf(a.nodes.map(n => n.translation));
  const rScale = scaleOf(a.nodes.map(n => n.rotation));
  const fScale = scaleOf(a.nodes.map(n => n.reactionForce));
  const mScale = scaleOf(a.nodes.map(n => n.reactionMoment));
  a.nodes.forEach((n, i) => {
    const m = b.nodes[i];
    const pairs = [['translation', uScale], ['rotation', rScale], ['reactionForce', fScale], ['reactionMoment', mScale]];
    for (const [field, scale] of pairs) {
      map(n[field]).forEach((v, k) => near(m[field][k], v, scale, rel, `${n.id}.${field}[${k}]`));
    }
  });
}

test('rigid translation to plant coordinates (1e5 m) leaves every result unchanged', () => {
  for (const seed of SEEDS) {
    const model = randomFrame(seed);
    const moved = clone(model);
    moved.nodes.forEach(n => { n.x += 1e5; n.y -= 2e5; n.z += 350; });
    for (const c of model.cases) {
      const a = solveFrame(model, c.id), b = solveFrame(moved, c.id);
      compareNodes(a, b, 1e-6);
      assert.ok(b.equilibrium.withinTolerance, `seed ${seed} ${c.id} equilibrium at plant coordinates`);
    }
  }
});

test('reversing member direction and reordering input lists changes no physical result', () => {
  for (const seed of SEEDS) {
    const model = randomFrame(seed);
    const shuffled = clone(model);
    shuffled.members.forEach(m => { [m.from, m.to] = [m.to, m.from]; });
    shuffled.members.reverse();
    shuffled.nodes.reverse();
    for (const c of model.cases) {
      const a = solveFrame(model, c.id), b = solveFrame(shuffled, c.id);
      const byId = new Map(b.nodes.map(n => [n.id, n]));
      compareNodes(a, { nodes: a.nodes.map(n => byId.get(n.id)) });
      const members = new Map(b.members.map(m => [m.id, m]));
      const sScale = Math.max(1, ...a.members.map(m => m.maxBendingStress));
      for (const m of a.members) {
        const r = members.get(m.id);
        near(r.maxBendingStress, m.maxBendingStress, sScale, 1e-8, m.id + ' bending');
        near(r.maxTorsionalShear, m.maxTorsionalShear, sScale, 1e-8, m.id + ' torsion');
        // Tension stays positive whichever end the member starts from.
        near(r.axialStressFrom, m.axialStressTo, sScale, 1e-8, m.id + ' axial');
      }
    }
  }
});

function rotationMatrix(axis, angle) {
  const [x, y, z] = axis.map(v => v / Math.hypot(...axis));
  const c = Math.cos(angle), s = Math.sin(angle), t = 1 - c;
  return [[t * x * x + c, t * x * y - s * z, t * x * z + s * y],
    [t * x * y + s * z, t * y * y + c, t * y * z - s * x],
    [t * x * z - s * y, t * y * z + s * x, t * z * z + c]];
}
const apply = (R, v) => R.map(row => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]);

test('rotating the whole model, its loads and gravity rotates every result (objectivity)', () => {
  for (const seed of SEEDS) {
    const model = randomFrame(seed);
    // Global-component restraints are not objective, so replace them with isotropic springs.
    for (const n of model.nodes) {
      if (!n.restraints.every(Boolean)) {
        const k = n.restraints.some(Boolean) || n.springs ? 2e6 : 0;
        n.restraints = [false, false, false, false, false, false];
        if (k) n.springs = [k, k, k, 0, 0, 0]; else delete n.springs;
      }
    }
    const R = rotationMatrix([0.3, -0.8, 0.52], 1.1 + seed / 10);
    const turned = clone(model);
    for (const n of turned.nodes) [n.x, n.y, n.z] = apply(R, [n.x, n.y, n.z]);
    for (const c of turned.cases) {
      c.gravity = apply(R, c.gravity);
      for (const l of c.nodalLoads) { l.force = apply(R, l.force); l.moment = apply(R, l.moment); }
      for (const m of c.supportMotions ?? []) { m.translation = apply(R, m.translation); m.rotation = apply(R, m.rotation); }
    }
    for (const c of model.cases) {
      compareNodes(solveFrame(model, c.id), solveFrame(turned, c.id), 1e-7, v => apply(R, v));
    }
  }
});

test('superposition: sustained + expansion equals one combined case', () => {
  for (const seed of SEEDS) {
    const model = randomFrame(seed);
    const [sus, exp] = model.cases;
    model.cases.push({ ...clone(sus), id: 'BOTH', name: 'Combined', deltaTemperature: exp.deltaTemperature,
      supportMotions: clone(exp.supportMotions) });
    const a = solveFrame(model, 'SUS'), b = solveFrame(model, 'EXP');
    const sum = { nodes: a.nodes.map((n, i) => Object.fromEntries(
      ['translation', 'rotation', 'reactionForce', 'reactionMoment'].map(f => [f, n[f].map((v, k) => v + b.nodes[i][f][k])]))) };
    sum.nodes.forEach((n, i) => { n.id = a.nodes[i].id; });
    compareNodes(sum, solveFrame(model, 'BOTH'), 1e-8);
  }
});

test('Maxwell–Betti reciprocity: δ_ij = δ_ji for unit loads on random frames', () => {
  for (const seed of SEEDS.slice(0, 15)) {
    const model = randomFrame(seed);
    const free = model.nodes.filter(n => !n.restraints.some(Boolean));
    if (free.length < 2) continue;
    const [p, q] = [free[0], free.at(-1)];
    const unit = (node, dof) => ({ id: 'U', name: 'unit', gravity: [0, 0, 0], fluidDensity: 0, deltaTemperature: 0, pressure: 0,
      nodalLoads: [{ node: node.id, force: [0, 1, 2].map(i => +(i === dof)), moment: [0, 0, 0] }] });
    for (const [a, b] of [[0, 2], [1, 1], [2, 0]]) {
      model.cases = [unit(p, a)];
      const dqb = solveFrame(model, 'U').nodes.find(n => n.id === q.id).translation[b];
      model.cases = [unit(q, b)];
      const dpa = solveFrame(model, 'U').nodes.find(n => n.id === p.id).translation[a];
      near(dqb, dpa, Math.max(Math.abs(dqb), 1e-12), 1e-7, `seed ${seed} reciprocity ${a}${b}`);
    }
  }
});

test('every random frame satisfies global force and moment balance', () => {
  for (const seed of Array.from({ length: 150 }, (_, i) => i + 1)) {
    const model = randomFrame(seed);
    for (const c of model.cases) assert.ok(solveFrame(model, c.id).equilibrium.withinTolerance, `seed ${seed} ${c.id}`);
  }
});
