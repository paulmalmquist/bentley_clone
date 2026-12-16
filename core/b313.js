// ASME B31.3 stress checks on solved Pipework cases.
//
//   sustained   320.2 (2018+):  S_L = √((|I_a·F_a/A_p| + S_b)² + (2·S_t)²) ≤ S_h,
//               S_b = √((I_i·M_i)² + (I_o·M_o)²)/Z, S_t = I_t·M_t/(2Z), F_a includes P·A_f,
//               Z and A_p from nominal wall less corrosion allowance.
//   expansion   319.4.4 (2018+): S_E = √((|i_a·F_a/A_p| + S_b)² + (2·S_t)²) ≤ S_A, on the range of
//               actions between two cases, S_b from i_i and i_o, nominal dimensions,
//               S_A = f(1.25·S_c + 0.25·S_h) or, liberal, f(1.25(S_c + S_h) − S_L), f = 6N^−0.2 ≤ f_m.
//   occasional  302.3.6: S_L(sustained) + S(occasional) ≤ 1.33·S_h.
//   pressure    304.1.2: t = P·D / (2(S·E·W + P·Y)), Y = 0.4, required t + c ≤ T(1 − mill tolerance).
//
// SIFs follow core/fittings.js (Appendix D). Stresses are evaluated at member ends and at the
// interior bending peak of straight members. Every row carries its inputs for hand checking.
import { solveFrame } from './frame.js';
import { validateModel } from './model.js';
import { assertSupportedMembers } from './flex-scope.js';
import { expandModel } from './geometry.js';
import { bendFactors, teeFactors, pointFactors, sustainedIndices } from './fittings.js';
import { resolveMaterial, allowableStress } from './materials.js';

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function properties(section, corroded) {
  const D = section.outerDiameter;
  const t = section.wallThickness - (corroded ? section.corrosionAllowance ?? 0 : 0);
  const d = D - 2 * t;
  return { D, t, d, Z: Math.PI * (D ** 4 - d ** 4) / (32 * D), Ap: Math.PI * (D * D - d * d) / 4 };
}

export function caseTemperature(model, loadCase) {
  return loadCase.temperature ?? model.design.installTemperature + loadCase.deltaTemperature;
}

function makeContext(model) {
  const analysis = expandModel(model);
  const sections = new Map(model.sections.map(s => [s.id, s]));
  const materials = new Map();
  for (const s of model.sections) {
    if (!s.material) continue;
    materials.set(s.id, resolveMaterial(model, s.material));
  }
  const cache = new Map();
  const solve = id => {
    if (!cache.has(id)) cache.set(id, solveFrame(model, id));
    return cache.get(id);
  };
  // Occasional loads act on the line as it sits under sustained load. With one-way supports or
  // friction, superposition fails, so solve the combined state and take the difference.
  const combined = (susId, occId) => {
    const key = susId + '\u0000' + occId;
    if (!cache.has(key)) {
      const sus = model.cases.find(c => c.id === susId), occ = model.cases.find(c => c.id === occId);
      let id = `${susId}+${occId}`;
      while (model.cases.some(c => c.id === id)) id += '+';
      const loads = new Map(sus.nodalLoads.map(l => [l.node, { node: l.node, force: [...l.force], moment: [...l.moment] }]));
      for (const l of occ.nodalLoads) {
        const prior = loads.get(l.node);
        if (!prior) loads.set(l.node, { node: l.node, force: [...l.force], moment: [...l.moment] });
        else for (let k = 0; k < 3; k++) { prior.force[k] += l.force[k]; prior.moment[k] += l.moment[k]; }
      }
      const both = { ...sus, id, name: `${sus.name} + ${occ.name}`, gravity: sus.gravity.map((g, k) => g + occ.gravity[k]),
        nodalLoads: [...loads.values()] };
      cache.set(key, solveFrame({ ...model, cases: [...model.cases, both] }, id));
    }
    return cache.get(key);
  };
  const material = sectionId => {
    const m = materials.get(sectionId);
    if (!m) throw new Error(`Section ${sectionId} has no material. Code checks need section.material for allowable stresses.`);
    return m;
  };
  return { model, analysis, sections, material, solve, combined, design: model.design };
}

// SIFs and the bending plane for one station, at the given pressure (for optional stiffening).
function factors(ctx, station, pressure) {
  const f = station.fitting;
  const section = ctx.sections.get(station.section);
  if (f.kind === 'bend') {
    const bend = ctx.analysis.bends.get(f.bend);
    const r = bendFactors({ outerDiameter: bend.section.outerDiameter, thickness: bend.thickness, radius: bend.radius,
      flangedEnds: bend.flangedEnds, pressure, modulus: bend.section.youngModulus, stiffening: ctx.design.pressureStiffening === true });
    return { ...r, normal: bend.normal, label: `Bend ${f.bend}` };
  }
  if (f.kind === 'tee') {
    const tee = ctx.analysis.tees.get(f.tee);
    const run = tee.runSection;
    const r = teeFactors(tee.fitting.type, { outerDiameter: run.outerDiameter, thickness: run.wallThickness,
      padThickness: tee.fitting.padThickness ?? 0 });
    let Z;
    // 319.4.4(c): reduced-outlet branch uses an effective section modulus.
    const branch = tee.branchSection;
    if (f.branch && branch.outerDiameter < run.outerDiameter) {
      const r2b = (branch.outerDiameter - branch.wallThickness) / 2;
      const Ts = Math.min(run.wallThickness, r.ii * branch.wallThickness);
      Z = Math.PI * r2b ** 2 * Ts;
    }
    return { ...r, normal: tee.normal, Z, label: `${tee.fitting.type} ${f.tee} ${f.branch ? 'branch' : 'run'}` };
  }
  if (f.kind === 'point') {
    const point = ctx.analysis.points.get(f.node);
    const r = pointFactors(point.fitting, { thickness: section.wallThickness, outerDiameter: section.outerDiameter,
      smallerOuterDiameter: point.small?.outerDiameter, smallerThickness: point.small?.wallThickness });
    return { ...r, label: `${point.fitting.type} ${f.node}` };
  }
  return { ii: 1, io: 1, label: 'straight pipe' };
}

// Resolve a global moment vector into in-plane, out-of-plane and torsion for a station.
function resolve(station, moment, normal) {
  const x = station.axis;
  const Mt = dot(moment, x);
  if (normal) {
    const Mi = dot(moment, normal);
    const Mo = dot(moment, cross(normal, x));
    return { Mi, Mo, Mt };
  }
  const bending = moment.map((v, a) => v - Mt * x[a]);
  return { Mi: Math.hypot(...bending), Mo: 0, Mt };
}

function stationMoments(station) {
  if (station.end === 'interior') return { Mi: station.bendingMagnitude, Mo: 0, Mt: station.torque };
  return null;
}

function location(station, label) {
  if (station.end === 'interior') return `${station.parent} at ${station.at.toPrecision(4)} m`;
  if (station.fitting.kind === 'bend') return `${label} at ${station.node}` + (station.member !== station.parent ? ` (${station.member})` : '');
  return `${station.parent} at ${station.node}${station.fitting.kind === 'none' ? '' : ' (' + label + ')'}`;
}

function sustainedStress(ctx, station, loadCase, { withPressure = true } = {}) {
  const section = ctx.sections.get(station.section);
  const p = properties(section, true);
  const fac = factors(ctx, station, loadCase.pressure);
  const idx = ctx.design.sustainedIndices === false ? { Ii: fac.ii, Io: fac.io, It: 1, Ia: 1 } : sustainedIndices(fac);
  const m = stationMoments(station) ?? resolve(station, station.moment, fac.normal);
  const Z = fac.Z ?? p.Z;
  const pressure = withPressure ? loadCase.pressure * p.d * p.d / (p.D * p.D - p.d * p.d) : 0;
  const Sa = idx.Ia * station.axial / p.Ap + pressure;
  const Sb = Math.hypot(idx.Ii * m.Mi, idx.Io * m.Mo) / Z;
  const St = idx.It * Math.abs(m.Mt) / (2 * Z);
  return { stress: Math.hypot(Math.abs(Sa) + Sb, 2 * St), Sa, Sb, St, ...idx, ii: fac.ii, io: fac.io, Z, label: fac.label, ...m };
}

function sustainedCheck(ctx, check) {
  const loadCase = ctx.model.cases.find(c => c.id === check.case);
  const result = ctx.solve(check.case);
  const T = check.temperature ?? caseTemperature(ctx.model, loadCase);
  return result.stations.map(station => {
    const s = sustainedStress(ctx, station, loadCase);
    const allowable = allowableStress(ctx.material(station.section), T);
    return row(station, s, allowable, { temperature: T });
  });
}

function fatigueFactor(cycles, fm) {
  return Math.max(0.15, Math.min(fm, 6.0 * cycles ** -0.2));
}

function expansionCheck(ctx, check) {
  const [a, b] = check.cases.map(id => ctx.model.cases.find(c => c.id === id));
  const [ra, rb] = check.cases.map(ctx.solve);
  const other = new Map(rb.stations.map(s => [s.id, s]));
  const temps = [a, b].map(c => caseTemperature(ctx.model, c));
  const [cold, hot] = [Math.min(...temps), Math.max(...temps)];
  const f = fatigueFactor(check.cycles, ctx.design.fm ?? 1);
  const sustained = check.sustained ? new Map(ctx.solve(check.sustained).stations.map(s => [s.id, s])) : null;
  const sustainedCase = check.sustained ? ctx.model.cases.find(c => c.id === check.sustained) : null;
  const rows = [];
  for (const station of ra.stations) {
    if (station.end === 'interior') continue;
    const sb = other.get(station.id);
    const range = station.moment.map((v, k) => v - sb.moment[k]);
    const section = ctx.sections.get(station.section);
    const p = properties(section, false);
    // Lower pressure of the two states: pressure stiffening is then least favourable.
    const fac = factors(ctx, station, Math.min(a.pressure, b.pressure));
    const m = resolve(station, range, fac.normal);
    const Z = fac.Z ?? p.Z;
    const Sa = Math.abs(station.axial - sb.axial) / p.Ap;
    const Sb = Math.hypot(fac.ii * m.Mi, fac.io * m.Mo) / Z;
    const St = Math.abs(m.Mt) / (2 * Z);
    const material = ctx.material(station.section);
    const Sc = allowableStress(material, cold), Sh = allowableStress(material, hot);
    let allowable = f * (1.25 * Sc + 0.25 * Sh);
    let SL;
    if (ctx.design.liberalAllowable && sustained) {
      SL = sustainedStress(ctx, sustained.get(station.id), sustainedCase).stress;
      if (SL < Sh) allowable = f * (1.25 * (Sc + Sh) - SL);
    }
    rows.push(row(station, { stress: Math.hypot(Sa + Sb, 2 * St), Sa, Sb, St, ii: fac.ii, io: fac.io, Z, label: fac.label, ...m },
      allowable, { f, Sc, Sh, cycles: check.cycles, ...(SL !== undefined ? { SL } : {}) }));
  }
  return rows;
}

function occasionalCheck(ctx, check) {
  const sus = ctx.model.cases.find(c => c.id === check.sustained);
  const occ = ctx.model.cases.find(c => c.id === check.occasional);
  const rs = ctx.solve(check.sustained);
  const rc = new Map(ctx.combined(check.sustained, check.occasional).stations.map(s => [s.id, s]));
  const T = check.temperature ?? caseTemperature(ctx.model, sus);
  return rs.stations.map(station => {
    const s1 = sustainedStress(ctx, station, sus);
    const c = rc.get(station.id);
    const delta = station.end === 'interior'
      ? { ...station, bendingMagnitude: Math.abs(c.bendingMagnitude - station.bendingMagnitude), torque: Math.abs(c.torque - station.torque), axial: c.axial - station.axial }
      : { ...station, moment: c.moment.map((v, k) => v - station.moment[k]), axial: c.axial - station.axial };
    const s2 = sustainedStress(ctx, delta, occ, { withPressure: false });
    const allowable = 1.33 * allowableStress(ctx.material(station.section), T);
    return row(station, { ...s1, stress: s1.stress + s2.stress, sustained: s1.stress, occasional: s2.stress }, allowable, { temperature: T });
  });
}

function pressureCheck(ctx, check) {
  const loadCase = ctx.model.cases.find(c => c.id === check.case);
  const T = check.temperature ?? caseTemperature(ctx.model, loadCase);
  const P = loadCase.pressure;
  const used = new Set(ctx.model.members.map(m => m.section));
  return ctx.model.sections.filter(s => used.has(s.id)).map(section => {
    const S = allowableStress(ctx.material(section.id), T);
    const E = section.jointFactor ?? 1, W = section.weldStrengthFactor ?? 1, Y = 0.4;
    const D = section.outerDiameter;
    const t = P * D / (2 * (S * E * W + P * Y));
    const c = section.corrosionAllowance ?? 0;
    const available = section.wallThickness * (1 - (section.millTolerance ?? 0.125));
    const required = t + c;
    const thick = t >= D / 6;
    return { location: `Section ${section.id}`, section: section.id, stress: required, allowable: available,
      ratio: required / available, pass: !thick && required <= available,
      details: { pressure: P, temperature: T, S, E, W, Y, t, c, available, ...(thick ? { note: 't ≥ D/6: 304.1.2(b) applies' } : {}) } };
  });
}

function row(station, s, allowable, extra) {
  const { stress, label, ...details } = s;
  return { location: location(station, label), station: station.id, member: station.parent, node: station.node,
    stress, allowable, ratio: stress / allowable, pass: stress <= allowable, details: { ...details, ...extra } };
}

const RUN = { sustained: sustainedCheck, expansion: expansionCheck, occasional: occasionalCheck, pressure: pressureCheck };

export function runCodeCheck(model) {
  validateModel(model);
  if (!model.design) throw new Error('Add a design block (code B31.3, installation temperature and checks) to run a code check.');
  assertSupportedMembers(model, 'B31.3 code check');
  const ctx = makeContext(model);
  const checks = model.design.checks.map(check => {
    const rows = RUN[check.type](ctx, check);
    const governing = rows.reduce((best, r) => (!best || r.ratio > best.ratio ? r : best), null);
    return { id: check.id, type: check.type, passed: rows.every(r => r.pass), governing, rows };
  });
  const used = [...new Set(model.design.checks.flatMap(c => [c.case, c.sustained, c.occasional, ...(c.cases ?? [])].filter(Boolean)))];
  const warnings = used.flatMap(id => ctx.solve(id).warnings.map(w => `${id}: ${w}`));
  return { code: 'B31.3', sifBasis: 'Appendix D', passed: checks.every(c => c.passed), checks, warnings };
}
