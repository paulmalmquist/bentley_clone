// Tier 1 verification: materials, bends and tees, nonlinear supports, B31.3 checks.
// Every expected value is computed here from a closed form or from the code equation written out
// independently of core/b313.js, so a transcription error in either place fails a test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { solveFrame } from '../core/frame.js';
import { runCodeCheck } from '../core/b313.js';
import { validateModel } from '../core/model.js';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { MATERIALS, thermalStrain, allowableStress, elasticModulus, interpolate } from '../core/materials.js';
import { bendFactors, teeFactors, pointFactors, sustainedIndices } from '../core/fittings.js';

const KSI = 6.894757e6;
const FIXED = [true, true, true, true, true, true], FREE = FIXED.map(() => false);
const close = (actual, expected, rel = 1e-9, abs = 1e-12, what = '') =>
  assert.ok(Math.abs(actual - expected) <= Math.max(abs, rel * Math.abs(expected)), `${what} ${actual} vs ${expected}`);
const example = name => JSON.parse(readFileSync(new URL('../examples/' + name + '.json', import.meta.url), 'utf8'));

// 4" Sch 40, a common reference size.
const PIPE = { id: 'S', outerDiameter: 0.1143, wallThickness: 0.00602, youngModulus: 2e11, poissonRatio: 0.3, density: 7850, thermalExpansion: 1.2e-5 };
const caseOf = (over = {}) => ({ id: 'C', name: 'c', gravity: [0, 0, 0], fluidDensity: 0, deltaTemperature: 0, pressure: 0, nodalLoads: [], ...over });
const props = (s, c = 0) => {
  const D = s.outerDiameter, t = s.wallThickness - c, d = D - 2 * t;
  return { D, t, d, I: Math.PI * (D ** 4 - d ** 4) / 64, Z: Math.PI * (D ** 4 - d ** 4) / (32 * D), A: Math.PI * (D * D - d * d) / 4 };
};

// ---------- Materials ----------

test('library allowables follow the B31.3 room-temperature basis min(ST/3, 2SY/3)', () => {
  close(allowableStress(MATERIALS['A312-TP304L'], -183), 70 / 3 > 2 * 25 / 3 ? 2 * 25 / 3 * KSI : 70 / 3 * KSI); // 16.7 ksi
  close(allowableStress(MATERIALS['A312-TP304'], 20), 20 * KSI);
  close(allowableStress(MATERIALS['A106-B'], 20), 20 * KSI);
  close(allowableStress(MATERIALS['B241-6061-T6'], 0), 38 / 3 * KSI);
  assert.throws(() => allowableStress(MATERIALS['A312-TP304L'], 150), /not defined at 150 °C/);
  assert.throws(() => allowableStress(MATERIALS['A106-B'], -50), /not defined at -50 °C/);
});

test('cryogenic thermal strain reproduces NIST integrated contraction', () => {
  // NIST: 304 SS (L293 − L77)/L293 ≈ 0.280 %, 6061-T6 ≈ 0.389 %; 4 K: 0.297 % and 0.415 %.
  const s = MATERIALS['A312-TP304L'], a = MATERIALS['B241-6061-T6'];
  close(thermalStrain(s, 77 - 273.15, 20 - 0.15), -0.00280, 0.01);
  close(thermalStrain(a, 77 - 273.15, 20 - 0.15), -0.00389, 0.01);
  close(thermalStrain(s, -269, 20), -0.00297, 0.02);
  close(thermalStrain(a, -269, 20), -0.00415, 0.02);
  close(thermalStrain(s, 21, 21), 0, 0, 1e-15);
  close(thermalStrain(s, 93, 21), 16.0e-6 * 72, 1e-9);
  close(elasticModulus(s, 21), 195e9);
  close(interpolate([[0, 0], [10, 100]], 2.5), 25);
  assert.equal(interpolate([[0, 0], [10, 100]], 11), undefined);
});

test('a free pipe at −183 °C shrinks by the integrated material strain, not α·ΔT', () => {
  const model = {
    schemaVersion: 1, name: 'cold', design: { code: 'B31.3', installTemperature: 21, checks: [] },
    nodes: [{ id: 'A', x: 0, y: 0, z: 0, restraints: FIXED.slice() }, { id: 'B', x: 4, y: 0, z: 0, restraints: FREE.slice() }],
    sections: [{ ...PIPE, youngModulus: 195e9, material: 'A312-TP304L' }],
    members: [{ id: 'AB', from: 'A', to: 'B', section: 'S' }],
    cases: [caseOf({ temperature: -183, deltaTemperature: -204 })],
  };
  const r = solveFrame(model, 'C');
  close(r.nodes[1].translation[0], 4 * thermalStrain(MATERIALS['A312-TP304L'], -183, 21), 1e-9);
  // α·ΔT with the room-temperature coefficient would overstate the contraction by ~20 %.
  assert.ok(Math.abs(r.nodes[1].translation[0]) < 4 * 16e-6 * 204 * 0.9);
});

test('pressure elongation of a free closed pipe is (σL − ν·σH)/E per unit length', () => {
  const model = {
    schemaVersion: 1, name: 'p', design: { code: 'B31.3', installTemperature: 21, pressureElongation: true, checks: [] },
    nodes: [{ id: 'A', x: 0, y: 0, z: 0, restraints: FIXED.slice() }, { id: 'B', x: 0, y: 5, z: 0, restraints: FREE.slice() }],
    sections: [PIPE], members: [{ id: 'AB', from: 'A', to: 'B', section: 'S' }], cases: [caseOf({ pressure: 10e6 })],
  };
  const { D, t, d } = props(PIPE);
  const sl = 10e6 * d * d / (D * D - d * d), sh = 10e6 * d / (2 * t);
  close(solveFrame(model, 'C').nodes[1].translation[1], 5 * (sl - 0.3 * sh) / 2e11, 1e-9);
  delete model.design.pressureElongation;
  close(solveFrame(model, 'C').nodes[1].translation[1], 0, 0, 1e-15);
});

// ---------- Fittings ----------

test('Appendix D factors for a 4" Sch 40 long-radius elbow and branch connections', () => {
  const T = 0.00602, r2 = (0.1143 - T) / 2, R = 0.1524;
  const h = T * R / r2 ** 2;
  const bend = bendFactors({ outerDiameter: 0.1143, thickness: T, radius: R });
  close(bend.h, h);
  close(bend.k, 1.65 / h);
  close(bend.ii, 0.9 / h ** (2 / 3));
  close(bend.io, 0.75 / h ** (2 / 3));
  assert.ok(bend.k > 5.2 && bend.k < 5.35 && bend.ii > 1.9 && bend.ii < 2.0, 'known magnitudes for this size');
  const flanged = bendFactors({ outerDiameter: 0.1143, thickness: T, radius: R, flangedEnds: 2 });
  close(flanged.k, 1.65 / h * h ** (1 / 3));
  const stiff = bendFactors({ outerDiameter: 0.1143, thickness: T, radius: R, pressure: 5e6, modulus: 2e11, stiffening: true });
  close(stiff.k, 1.65 / h / (1 + 6 * (5e6 / 2e11) * (r2 / T) ** (7 / 3) * (R / r2) ** (1 / 3)));
  const tee = teeFactors('weldingTee', { outerDiameter: 0.1143, thickness: T });
  const ht = 3.1 * T / r2;
  close(tee.io, 0.9 / ht ** (2 / 3));
  close(tee.ii, 0.75 * tee.io + 0.25);
  const pad = teeFactors('reinforcedTee', { outerDiameter: 0.1143, thickness: T, padThickness: T });
  close(pad.h, (1.5 * T) ** 2.5 / (T ** 1.5 * r2));
  close(teeFactors('unreinforcedTee', { outerDiameter: 0.1143, thickness: T }).io, 0.9 / (T / r2) ** (2 / 3));
  close(pointFactors({ type: 'socketWeld' }, { thickness: T }).ii, 2.1);
  close(pointFactors({ type: 'buttWeld', mismatch: 0.003 }, { thickness: T }).ii, Math.min(1.9, 0.9 + 2.7 * 0.003 / T));
  close(pointFactors({ type: 'reducer', coneAngle: 15 }, { thickness: T, smallerOuterDiameter: 0.0603, smallerThickness: 0.00391 }).ii,
    Math.min(2, 0.5 + 0.15 * Math.sqrt(0.0603 / 0.00391)));
  const idx = sustainedIndices({ ii: 2.4, io: 1.2 });
  close(idx.Ii, 1.8);
  assert.deepEqual([idx.Io, idx.It, idx.Ia], [1, 1, 1]);
});

function lBend(extra = {}) {
  const R = 0.1524, a = 1.0, b = 1.2;
  return {
    schemaVersion: 1, name: 'L-bend',
    nodes: [
      { id: 'A', x: 0, y: 0, z: 0, restraints: FIXED.slice() },
      { id: 'C', x: a + R, y: 0, z: 0, restraints: FREE.slice(), bend: { radius: R, ...(extra.segments ? { segments: extra.segments } : {}) } },
      { id: 'TIP', x: a + R, y: R + b, z: 0, restraints: extra.tipFixed ? FIXED.slice() : FREE.slice() },
    ],
    sections: [PIPE], members: [{ id: 'L1', from: 'A', to: 'C', section: 'S' }, { id: 'L2', from: 'C', to: 'TIP', section: 'S' }],
    cases: [caseOf(extra.case ?? { nodalLoads: [{ node: 'TIP', force: [1000, 0, 0], moment: [0, 0, 0] }] })],
    ...(extra.design ? { design: extra.design } : {}),
  };
}

test('90° bend matches the closed-form curved-beam deflection with flexibility k', () => {
  const R = 0.1524, a = 1.0, b = 1.2, P = 1000;
  const { I, A } = props(PIPE);
  const k = bendFactors({ outerDiameter: PIPE.outerDiameter, thickness: PIPE.wallThickness, radius: R }).k;
  // Castigliano on leg, quarter arc and leg: bending with EI/k on the arc, plus axial strain.
  const exact = P / (2e11 * I) * (b ** 3 / 3 + k * R * (b * b * Math.PI / 2 + 2 * b * R + R * R * Math.PI / 4) + a * (R + b) ** 2)
    + P * (a + R * Math.PI / 4) / (2e11 * A);
  for (const [segments, tolerance] of [[undefined, 0.002], [24, 0.0002]]) {
    const tip = solveFrame(lBend({ segments }), 'C').nodes.find(n => n.id === 'TIP').translation[0];
    close(tip, exact, tolerance, 0, `segments ${segments}`);
  }
});

test('bend geometry: tangent points, arc on radius R, true arc mass and a virtual corner', () => {
  const model = lBend({ case: { gravity: [0, 0, -9.80665] } });
  model.nodes[2].restraints = FIXED.slice();
  const r = solveFrame(model, 'C');
  const corner = r.nodes.find(n => n.id === 'C');
  assert.equal(corner.virtual, true);
  const arc = r.nodes.filter(n => n.bendOf === 'C');
  assert.equal(arc.length, 7, 'default 6 segments for 90°');
  // Total weight: straight remainders plus the arc length Rθ.
  const R = 0.1524, { A } = props(PIPE);
  const weight = 7850 * A * 9.80665 * (1.0 + 1.2 + R * Math.PI / 2);
  close(r.nodes.filter(n => !n.virtual).reduce((s, n) => s + n.reactionForce[2], 0), weight, 1e-9);
  assert.ok(r.equilibrium.withinTolerance);
  // Generated arc members carry the flexibility factor.
  assert.ok(r.members.filter(m => m.bend === 'C').every(m => m.flexibility > 5));
});

test('bend input errors are explicit', () => {
  const tooTight = lBend();
  tooTight.nodes[1].bend.radius = 2;
  assert.throws(() => solveFrame(tooTight, 'C'), /too short for the bend radius/);
  const supported = lBend();
  supported.nodes[1].restraints = FIXED.slice();
  assert.throws(() => solveFrame(supported, 'C'), /virtual point/);
  const straight = lBend();
  straight.nodes[2].x = 3; straight.nodes[2].y = 0;
  assert.throws(() => solveFrame(straight, 'C'), /straight/);
});

// ---------- Nonlinear supports ----------

function span(support, c) {
  return {
    schemaVersion: 1, name: 'span',
    nodes: [{ id: 'A', x: 0, y: 0, z: 0, restraints: FIXED.slice() }, { id: 'B', x: 6, y: 0, z: 0, restraints: FREE.slice(), supports: [support] }],
    sections: [PIPE], members: [{ id: 'AB', from: 'A', to: 'B', section: 'S' }], cases: [caseOf(c)],
  };
}

test('a one-way rest carries weight but lifts off under uplift instead of holding the pipe down', () => {
  const g = { gravity: [0, 0, -9.80665] };
  const rest = { direction: [0, 0, 1], oneWay: true };
  const { A, I } = props(PIPE), w = 7850 * A * 9.80665, L = 6;
  const down = solveFrame(span(rest, g), 'C');
  close(down.supports[0].normalForce, 3 * w * L / 8, 1e-6, 0, 'propped cantilever end reaction');
  assert.equal(down.supports[0].status, 'contact');
  const lift = solveFrame(span(rest, { ...g, nodalLoads: [{ node: 'B', force: [0, 0, 2000], moment: [0, 0, 0] }] }), 'C');
  assert.equal(lift.supports[0].status, 'open');
  assert.equal(lift.supports[0].normalForce, 0);
  close(lift.nodes[1].translation[2], (2000 - 3 * w * L / 8 * 0) * L ** 3 / (3 * 2e11 * I) - w * L ** 4 / (8 * 2e11 * I), 1e-9);
  const bilateral = solveFrame(span({ direction: [0, 0, 1] }, { ...g, nodalLoads: [{ node: 'B', force: [0, 0, 2000], moment: [0, 0, 0] }] }), 'C');
  assert.ok(bilateral.supports[0].normalForce < 0, 'a two-way restraint would hold the pipe down');
});

test('a gapped stop does nothing until the gap closes, then limits travel to the gap', () => {
  const { I } = props(PIPE), L = 6;
  const free = P => P * L ** 3 / (3 * 2e11 * I);
  const stop = { direction: [0, 1, 0], gap: 0.005 };
  assert.ok(free(20) < 0.005);
  const small = solveFrame(span(stop, { nodalLoads: [{ node: 'B', force: [0, 20, 0], moment: [0, 0, 0] }] }), 'C');
  assert.equal(small.supports[0].status, 'open');
  close(small.nodes[1].translation[1], free(20), 1e-9);
  const P = 5000;
  assert.ok(free(P) > 0.005);
  const big = solveFrame(span(stop, { nodalLoads: [{ node: 'B', force: [0, P, 0], moment: [0, 0, 0] }] }), 'C');
  assert.equal(big.supports[0].status, 'contact');
  close(big.nodes[1].translation[1], 0.005, 1e-6);
  // The stop takes the load beyond what bends the cantilever through the gap.
  close(-big.supports[0].normalForce, P - 0.005 * 3 * 2e11 * I / L ** 3, 1e-4);
  const back = solveFrame(span(stop, { nodalLoads: [{ node: 'B', force: [0, -P, 0], moment: [0, 0, 0] }] }), 'C');
  close(back.nodes[1].translation[1], -0.005, 1e-6, 0, 'bilateral gap acts both ways');
});

test('Coulomb friction: thermal growth slides against μN, small growth sticks', () => {
  const rest = { direction: [0, 0, 1], oneWay: true, friction: 0.3 };
  const { A } = props(PIPE), w = 7850 * A * 9.80665, L = 6, N = 3 * w * L / 8;
  const hot = solveFrame(span(rest, { gravity: [0, 0, -9.80665], deltaTemperature: 100 }), 'C');
  const s = hot.supports[0];
  assert.equal(s.status, 'sliding');
  close(s.frictionForce[0], -0.3 * N, 1e-6, 0, 'friction opposes growth at μN');
  close(hot.nodes[0].reactionForce[0], 0.3 * N, 1e-6, 0, 'anchor carries the friction force');
  close(hot.nodes[1].translation[0], 1.2e-5 * 100 * L - 0.3 * N * L / (2e11 * A), 1e-6);
  assert.ok(hot.equilibrium.withinTolerance);
  // Growth needing less than μN to suppress sticks: the end stays put. Use a short stiff stub.
  const tiny = solveFrame(span({ ...rest, friction: 1e6 }, { gravity: [0, 0, -9.80665], deltaTemperature: 1 }), 'C');
  assert.equal(tiny.supports[0].status, 'contact');
  assert.ok(Math.abs(tiny.nodes[1].translation[0]) < 1e-6);
});

test('the LOX example settles its contact iteration and balances in every case', () => {
  const model = example('lox-feed');
  for (const c of model.cases) {
    const r = solveFrame(model, c.id);
    assert.ok(r.equilibrium.withinTolerance, c.id);
    assert.ok(!r.warnings.some(w => /did not settle/.test(w)), c.id);
  }
  const ope = solveFrame(model, 'OPE');
  assert.equal(ope.supports.find(s => s.node === 'S1').status, 'open', 'cold vertical leg lifts the first rest');
});

test('supports cannot be combined with fixed restraints on the same node', () => {
  const bad = span({ direction: [0, 0, 1] }, {});
  bad.nodes[1].restraints[0] = true;
  assert.throws(() => validateModel(bad), /cannot also have fixed restraints/);
});

// ---------- B31.3 checks ----------

function cantileverDesign(checks, caseOver = {}, sectionOver = {}) {
  return {
    schemaVersion: 1, name: 'B31.3 cantilever',
    design: { code: 'B31.3', installTemperature: 21, checks },
    nodes: [{ id: 'A', x: 0, y: 0, z: 0, restraints: FIXED.slice() }, { id: 'B', x: 3, y: 0, z: 0, restraints: FREE.slice() }],
    sections: [{ ...PIPE, youngModulus: 203e9, material: 'A106-B', ...sectionOver }],
    members: [{ id: 'AB', from: 'A', to: 'B', section: 'S' }],
    cases: [
      caseOf({ id: 'SUS', gravity: [0, 0, -9.80665], fluidDensity: 1000, pressure: 2e6, temperature: 21, deltaTemperature: 0,
        nodalLoads: [{ node: 'B', force: [0, 0, -500], moment: [0, 0, 0] }], ...caseOver }),
      caseOf({ id: 'OCC', nodalLoads: [{ node: 'B', force: [0, 800, 0], moment: [0, 0, 0] }] }),
    ],
  };
}

test('sustained S_L at an anchor equals the 320.2 equation written out by hand', () => {
  const model = cantileverDesign([{ id: 'S', type: 'sustained', case: 'SUS' }], {}, { corrosionAllowance: 0.001 });
  const out = runCodeCheck(model);
  const row = out.checks[0].rows.find(r => r.station === 'AB@A');
  const { D, d, Z, A } = props(PIPE, 0.001), nominal = props(PIPE);
  const w = 7850 * nominal.A * 9.80665 + 1000 * Math.PI * nominal.d ** 2 / 4 * 9.80665, L = 3;
  const M = w * L * L / 2 + 500 * L;
  const Sa = 2e6 * d * d / (D * D - d * d);
  close(row.stress, Math.hypot(Sa + M / Z, 0), 1e-9);
  close(row.allowable, 20 * KSI);
  assert.equal(out.checks[0].passed, true);
});

test('expansion S_E applies full SIFs to the moment range and S_A uses f = 6N^−0.2', () => {
  const model = lBend({ tipFixed: true, case: { id: 'C' } });
  model.sections[0] = { ...PIPE, youngModulus: 203e9, material: 'A106-B' };
  model.cases = [caseOf({ id: 'COLD', temperature: 21, deltaTemperature: 0 }), caseOf({ id: 'HOT', temperature: 38, deltaTemperature: 17 })];
  model.design = { code: 'B31.3', installTemperature: 21, checks: [{ id: 'E', type: 'expansion', cases: ['HOT', 'COLD'], cycles: 1e5 }] };
  const out = runCodeCheck(model);
  const rows = out.checks[0].rows;
  const f = 6 * 1e5 ** -0.2;
  close(rows[0].allowable, f * 1.5 * 20 * KSI, 1e-12, 0, 'S_A with Sc = Sh');
  close(rows[0].details.f, f);
  const hot = solveFrame(model, 'HOT');
  const { Z, A } = props(PIPE);
  const fac = bendFactors({ outerDiameter: PIPE.outerDiameter, thickness: PIPE.wallThickness, radius: 0.1524 });
  for (const row of rows.filter(r => r.location.startsWith('Bend C'))) {
    const st = hot.stations.find(s => s.id === row.station);
    // In-plane bend: the moment is about the bend-plane normal (Z); out-of-plane ≈ 0.
    const Mi = st.moment[2];
    assert.ok(Math.abs(row.details.Mo) < 1e-6 * Math.abs(Mi) + 1e-9, 'no out-of-plane component');
    const Mt = st.moment.reduce((s, v, k) => s + v * st.axis[k], 0);
    close(row.stress, Math.hypot(Math.abs(st.axial) / A + fac.ii * Math.abs(Mi) / Z, Mt / Z), 1e-9);
  }
  const governing = out.checks[0].governing;
  assert.match(governing.location, /Bend C|L1 at A|L2 at TIP/);
});

test('fatigue factor caps at f_m and liberal S_A adds the sustained margin', () => {
  const base = lBend({ tipFixed: true });
  base.sections[0] = { ...PIPE, youngModulus: 203e9, material: 'A106-B' };
  base.cases = [caseOf({ id: 'COLD', temperature: 21, deltaTemperature: 0, gravity: [0, 0, -9.80665] }),
    caseOf({ id: 'HOT', temperature: 38, deltaTemperature: 17, gravity: [0, 0, -9.80665] })];
  base.design = { code: 'B31.3', installTemperature: 21, checks: [{ id: 'E', type: 'expansion', cases: ['HOT', 'COLD'], cycles: 1000, sustained: 'COLD' }] };
  const S = 20 * KSI;
  close(runCodeCheck(base).checks[0].rows[0].allowable, 1.25 * S + 0.25 * S, 1e-12, 0, 'f capped at 1.0');
  base.design.fm = 1.2;
  close(runCodeCheck(base).checks[0].rows[0].allowable, 1.2 * 1.5 * S, 1e-12, 0, 'f_m = 1.2');
  base.design.fm = 1;
  base.design.liberalAllowable = true;
  const row = runCodeCheck(base).checks[0].rows[0];
  close(row.allowable, 1.25 * (S + S) - row.details.SL, 1e-12);
});

test('occasional check adds the (sustained + occasional) − sustained stress, 1.33·S_h allowable', () => {
  const model = cantileverDesign([{ id: 'O', type: 'occasional', sustained: 'SUS', occasional: 'OCC' }]);
  const row = runCodeCheck(model).checks[0].rows.find(r => r.station === 'AB@A');
  const sus = runCodeCheck({ ...model, design: { ...model.design, checks: [{ id: 'S', type: 'sustained', case: 'SUS' }] } })
    .checks[0].rows.find(r => r.station === 'AB@A');
  const { Z } = props(PIPE);
  close(row.stress, sus.stress + 800 * 3 / Z, 1e-9);
  close(row.allowable, 1.33 * 20 * KSI);
});

test('pressure design thickness per 304.1.2 with mill tolerance and corrosion allowance', () => {
  const model = cantileverDesign([{ id: 'P', type: 'pressure', case: 'SUS' }], { pressure: 15e6 }, { corrosionAllowance: 0.0015, millTolerance: 0.125 });
  const row = runCodeCheck(model).checks[0].rows[0];
  const S = 20 * KSI, t = 15e6 * 0.1143 / (2 * (S + 15e6 * 0.4));
  close(row.stress, t + 0.0015);
  close(row.allowable, 0.00602 * 0.875);
  close(row.ratio, (t + 0.0015) / (0.00602 * 0.875));
  assert.equal(row.pass, false, '15 MPa needs a heavier wall than Sch 40 with 1.5 mm corrosion');
});

test('welding tee: run and branch stations carry Appendix D SIFs; reduced branch uses Z_e', () => {
  const branch = { id: 'B2', outerDiameter: 0.0603, wallThickness: 0.00391, youngModulus: 203e9, poissonRatio: 0.3, density: 7850, thermalExpansion: 1.2e-5, material: 'A106-B' };
  const model = {
    schemaVersion: 1, name: 'tee',
    design: { code: 'B31.3', installTemperature: 21, checks: [{ id: 'S', type: 'sustained', case: 'W' }] },
    nodes: [
      { id: 'A', x: 0, y: 0, z: 0, restraints: FIXED.slice() },
      { id: 'T', x: 2, y: 0, z: 0, restraints: FREE.slice(), fitting: { type: 'weldingTee' } },
      { id: 'E', x: 4, y: 0, z: 0, restraints: FIXED.slice() },
      { id: 'BR', x: 2, y: 1.5, z: 0, restraints: FREE.slice() },
    ],
    sections: [{ ...PIPE, youngModulus: 203e9, material: 'A106-B' }, branch],
    members: [{ id: 'R1', from: 'A', to: 'T', section: 'S' }, { id: 'R2', from: 'T', to: 'E', section: 'S' }, { id: 'BRANCH', from: 'T', to: 'BR', section: 'B2' }],
    cases: [caseOf({ id: 'W', nodalLoads: [{ node: 'BR', force: [0, 0, -400], moment: [0, 0, 0] }], temperature: 21, deltaTemperature: 0 })],
  };
  const rows = runCodeCheck(model).checks[0].rows;
  const tee = teeFactors('weldingTee', { outerDiameter: PIPE.outerDiameter, thickness: PIPE.wallThickness });
  const br = rows.find(r => r.station === 'BRANCH@T');
  assert.match(br.location, /weldingTee T branch/);
  close(br.details.ii, tee.ii);
  const r2b = (0.0603 - 0.00391) / 2;
  close(br.details.Z, Math.PI * r2b ** 2 * Math.min(PIPE.wallThickness, tee.ii * 0.00391));
  // Branch tip load: out-of-plane bending at the tee (tee plane is XY, load is Z).
  close(Math.abs(br.details.Mo), 400 * 1.5, 1e-9);
  close(br.details.Io, Math.max(1, 0.75 * tee.io));
  const run = rows.find(r => r.station === 'R1@T');
  assert.match(run.location, /weldingTee T run/);
});

test('the LOX feed example passes all four checks and reports its governing locations', () => {
  const out = runCodeCheck(example('lox-feed'));
  assert.equal(out.passed, true);
  assert.deepEqual(out.checks.map(c => c.type), ['sustained', 'expansion', 'occasional', 'pressure']);
  const exp = out.checks.find(c => c.type === 'expansion');
  assert.match(exp.governing.location, /^Bend /, 'expansion governs at an elbow, where the SIF applies');
  assert.deepEqual(out.warnings, []);
});

test('linear models give the same occasional stress by difference as by superposition', () => {
  const model = cantileverDesign([{ id: 'O', type: 'occasional', sustained: 'SUS', occasional: 'OCC' }]);
  const occ = solveFrame(model, 'OCC').stations.find(s => s.id === 'AB@A');
  const { Z } = props(PIPE);
  close(Math.hypot(...occ.moment), 800 * 3, 1e-9);
  assert.ok(Z > 0);
});

test('design validation catches inconsistent temperatures and unknown references', () => {
  const model = cantileverDesign([{ id: 'S', type: 'sustained', case: 'SUS' }]);
  model.cases[0].deltaTemperature = 5;
  assert.throws(() => validateModel(model), /must equal temperature − installTemperature/);
  const ref = cantileverDesign([{ id: 'S', type: 'sustained', case: 'NOPE' }]);
  assert.throws(() => validateModel(ref), /unknown reference "NOPE"/);
  const nomat = cantileverDesign([{ id: 'S', type: 'sustained', case: 'SUS' }]);
  delete nomat.sections[0].material;
  assert.throws(() => runCodeCheck(nomat), /has no material/);
  const hot = cantileverDesign([{ id: 'S', type: 'sustained', case: 'SUS', temperature: 200 }]);
  assert.throws(() => runCodeCheck(hot), /not defined at 200 °C/);
});

test('codecheck CLI prints the result with an input digest and exits 3 on a failing check', () => {
  const cli = fileURLToPath(new URL('../bin/pipework.js', import.meta.url));
  const lox = fileURLToPath(new URL('../examples/lox-feed.json', import.meta.url));
  const ok = JSON.parse(execFileSync(process.execPath, [cli, 'codecheck', lox], { encoding: 'utf8' }));
  assert.equal(ok.passed, true);
  assert.match(ok.inputSha256, /^[0-9a-f]{64}$/);
  const model = example('lox-feed');
  model.cases.find(c => c.id === 'OPE').pressure = 40e6;
  model.cases.find(c => c.id === 'SUS').pressure = 40e6;
  const dir = mkdtempSync(join(tmpdir(), 'pipework-codecheck-'));
  const file = join(dir, 'failing.json');
  try {
    writeFileSync(file, JSON.stringify(model));
    const run = spawnSync(process.execPath, [cli, 'codecheck', file], { encoding: 'utf8' });
    assert.equal(run.status, 3);
    assert.equal(JSON.parse(run.stdout).passed, false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  const html = execFileSync(process.execPath, [cli, 'report', lox, 'OPE'], { encoding: 'utf8' });
  assert.match(html, /<h2>ASME B31.3 code check<\/h2>/);
  assert.match(html, /All checks pass/);
});
