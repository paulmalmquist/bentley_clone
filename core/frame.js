import { validateModel } from './model.js';
import { solveDryFitUp } from './fit-up.js';
import { assertSupportedMembers } from './flex-scope.js';
import { checkEquilibrium } from './equilibrium.js';
import { expandModel } from './geometry.js';
import { bendFactors } from './fittings.js';
import { resolveMaterial, thermalStrain, elasticModulus } from './materials.js';

const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const squareMatrix = n => Array.from({ length: n }, () => new Float64Array(n));

function localAxes(start, end) {
  const offset = [end.x - start.x, end.y - start.y, end.z - start.z];
  const length = Math.hypot(...offset);
  const x = offset.map(value => value / length);
  const reference = Math.abs(x[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0];
  const normal = cross(reference, x);
  const magnitude = Math.hypot(...normal);
  const y = normal.map(value => value / magnitude);
  return { length, axes: [x, y, cross(x, y)] };
}

function elementStiffness(length, axialRigidity, torsionRigidity, bendingRigidity) {
  const matrix = squareMatrix(12);
  for (const [i, j, rigidity] of [[0, 6, axialRigidity], [3, 9, torsionRigidity]]) {
    const k = rigidity / length;
    matrix[i][i] = matrix[j][j] = k;
    matrix[i][j] = matrix[j][i] = -k;
  }
  const a = 12 * bendingRigidity / length ** 3;
  const b = 6 * bendingRigidity / length ** 2;
  const c = 4 * bendingRigidity / length;
  const d = 2 * bendingRigidity / length;
  // Rotation about local y is the negative slope of the local z deflection.
  for (const [indices, sign] of [[[1, 5, 7, 11], 1], [[2, 4, 8, 10], -1]]) {
    const h = sign * b;
    const block = [[a, h, -a, h], [h, c, -h, d], [-a, -h, a, -h], [h, d, -h, c]];
    indices.forEach((row, i) => indices.forEach((col, j) => { matrix[row][col] = block[i][j]; }));
  }
  return matrix;
}

// Axial strain the member would take if unrestrained: thermal (integrated material curve when the
// case gives a metal temperature) plus, optionally, closed-end pressure elongation.
function freeAxialStrain(section, loadCase, design, material) {
  let strain;
  if (Number.isFinite(loadCase.temperature) && material?.thermalStrain) {
    strain = thermalStrain(material, loadCase.temperature, design.installTemperature);
  } else {
    strain = section.thermalExpansion * loadCase.deltaTemperature;
  }
  if (design?.pressureElongation && loadCase.pressure > 0) {
    const { outerDiameter: D, wallThickness: t, youngModulus: E, poissonRatio: nu } = section;
    const d = D - 2 * t;
    const longitudinal = loadCase.pressure * d * d / (D * D - d * d);
    const hoop = loadCase.pressure * d / (2 * t);
    strain += (longitudinal - nu * hoop) / E;
  }
  return strain;
}

function makeElement(member, nodes, section, loadCase, startIndex, endIndex, options = {}) {
  const { length, axes } = localAxes(nodes[startIndex], nodes[endIndex]);
  const { outerDiameter: od, wallThickness: t, youngModulus: E } = section;
  const bore = od - 2 * t;
  // Factored differences retain accuracy for thin annuli.
  const area = Math.PI * t * (od - t);
  const inertia = area * (od * od + bore * bore) / 16;
  const fluidArea = Math.PI * bore * bore / 4;
  const perLength = (section.density * area + loadCase.fluidDensity * fluidArea) * (member.weightScale ?? 1);
  const q = axes.map(axis => perLength * dot(axis, loadCase.gravity));
  const strain = options.strain ?? section.thermalExpansion * loadCase.deltaTemperature;
  const axialThermalForce = E * area * strain;
  const force = new Float64Array(12);
  for (let j = 0; j < 3; j++) force[j] = force[j + 6] = q[j] * length / 2;
  force[0] -= axialThermalForce;
  force[6] += axialThermalForce;
  force[4] = -q[2] * length ** 2 / 12;
  force[10] = -force[4];
  force[5] = q[1] * length ** 2 / 12;
  force[11] = -force[5];
  const G = E / (2 * (1 + section.poissonRatio));
  // A bend's flexibility factor k divides its bending rigidity; torsion and axial are unchanged.
  const flexibility = options.flexibility ?? 1;
  const stiffness = elementStiffness(length, E * area, 2 * G * inertia, E * inertia / flexibility);
  const dofs = Array.from({ length: 12 }, (_, i) => 6 * (i < 6 ? startIndex : endIndex) + i % 6);
  return { member, section, bore, area, inertia, length, axes, q, dofs, stiffness, force, flexibility };
}

function assemble(element, globalK, globalF) {
  const { stiffness, force, axes, dofs } = element;
  // Each 3-vector (translation, rotation, translation, rotation) uses the same rotation.
  for (let i = 0; i < 12; i++) {
    const rowBase = i - i % 3;
    for (let a = 0; a < 3; a++) {
      const row = dofs[rowBase + a];
      const direction = axes[i % 3][a];
      if (direction === 0) continue;
      globalF[row] += direction * force[i];
      for (let j = 0; j < 12; j++) {
        const weight = direction * stiffness[i][j];
        if (weight === 0) continue;
        const colBase = j - j % 3;
        for (let b = 0; b < 3; b++) globalK[row][dofs[colBase + b]] += weight * axes[j % 3][b];
      }
    }
  }
}

function solveDisplacements(K, f, free, prescribed) {
  const n = free.length;
  const scale = free.map(d => Math.sqrt(K[d][d]));
  const unstable = 'Unstable or ill-conditioned frame. Check restraints, connectivity and geometry.';
  if (scale.some(s => !(s > 0) || !Number.isFinite(s))) throw new Error(unstable);
  const L = squareMatrix(n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let v = K[free[i]][free[j]] / scale[i] / scale[j];
      for (let k = 0; k < j; k++) v -= L[i][k] * L[j][k];
      if (i === j) {
        if (!(v > 1e-12)) throw new Error(unstable);
        L[i][j] = Math.sqrt(v);
      } else {
        L[i][j] = v / L[j][j];
      }
    }
  }
  const imposed = [];
  prescribed.forEach((value, dof) => { if (value !== 0) imposed.push(dof); });
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const row = free[i];
    let rhs = f[row];
    for (const dof of imposed) rhs -= K[row][dof] * prescribed[dof];
    let v = rhs / scale[i];
    for (let j = 0; j < i; j++) v -= L[i][j] * y[j];
    y[i] = v / L[i][i];
  }
  const u = prescribed.slice();
  for (let i = n - 1; i >= 0; i--) {
    let v = y[i];
    for (let j = i + 1; j < n; j++) v -= L[j][i] * y[j];
    y[i] = v / L[i][i];
    u[free[i]] = y[i] / scale[i];
  }
  return u;
}

// Isolate real roots on [0, 1] by splitting at derivative roots.
// The highest degree used here is three.
function interiorRoots(coefficients) {
  const scale = Math.max(...coefficients.map(Math.abs));
  if (scale === 0) return [];
  const p = coefficients.map(c => c / scale);
  while (p.length > 1 && Math.abs(p.at(-1)) < 1e-15) p.pop();
  if (p.length === 1) return [];
  if (p.length === 2) {
    const root = -p[0] / p[1];
    return root > 0 && root < 1 ? [root] : [];
  }
  const critical = interiorRoots(p.slice(1).map((c, i) => c * (i + 1)));
  const stations = [0, ...critical, 1];
  const evaluate = s => p.reduceRight((value, c) => value * s + c, 0);
  const roots = critical.filter(s => Math.abs(evaluate(s)) < 1e-13);
  for (let i = 1; i < stations.length; i++) {
    let lo = stations[i - 1], hi = stations[i];
    const lowValue = evaluate(lo);
    if (lowValue * evaluate(hi) >= 0) continue;
    for (let j = 0; j < 52; j++) {
      const mid = (lo + hi) / 2;
      if (lowValue * evaluate(mid) > 0) lo = mid;
      else hi = mid;
    }
    roots.push((lo + hi) / 2);
  }
  return roots.sort((a, b) => a - b);
}

function peakBending(actions, q, length) {
  // Equilibrium of a cut at normalized station s gives M(s) = a + b*s + c*s^2.
  const a = [-actions[4], -actions[5]];
  const b = [-actions[2] * length, actions[1] * length];
  const c = [-q[2] * length ** 2 / 2, q[1] * length ** 2 / 2];
  const scale = Math.max(...[...a, ...b, ...c].map(Math.abs));
  if (scale === 0) return { moment: 0, station: 0 };
  const [A, B, C] = [a, b, c].map(v => v.map(component => component / scale));
  const derivative = [dot(A, B), dot(B, B) + 2 * dot(A, C), 3 * dot(B, C), 2 * dot(C, C)];
  let moment = 0, station = 0;
  for (const s of [0, ...interiorRoots(derivative), 1]) {
    const magnitude = Math.hypot(...a.map((v, k) => v + s * (b[k] + s * c[k])));
    if (magnitude > moment) { moment = magnitude; station = s; }
  }
  return { moment, station };
}

function memberResult(element, u, pressure) {
  const { member, section, dofs, stiffness, axes, force, q, length, area, inertia, bore } = element;
  const localU = [];
  for (let i = 0; i < 12; i += 3) {
    const globalVector = dofs.slice(i, i + 3).map(d => u[d]);
    localU.push(...axes.map(axis => dot(axis, globalVector)));
  }
  const localEndForces = stiffness.map((row, i) => dot(row, localU) - force[i]);
  const { moment, station } = peakBending(localEndForces, q, length);
  const maxBendingStress = moment * (section.outerDiameter / 2) / inertia;
  const hoopStress = pressure * bore / (2 * section.wallThickness);
  // Closed-end longitudinal pressure stress, P·d²/(D²−d²). Not included in axial stress or reactions.
  const longitudinalPressureStress = pressure * bore * bore / (section.outerDiameter ** 2 - bore * bore);
  // The two faces of a member have opposite outward normals. Tension is positive on both.
  const axialStressFrom = -localEndForces[0] / area;
  const axialStressTo = localEndForces[6] / area;
  const maxAxialStress = Math.max(Math.abs(axialStressFrom), Math.abs(axialStressTo));
  const shaftTorque = Math.max(Math.abs(localEndForces[3]), Math.abs(localEndForces[9]));
  const maxTorsionalShear = shaftTorque * section.outerDiameter / (4 * inertia);
  if (![...localEndForces, length, station, moment, maxBendingStress, hoopStress, longitudinalPressureStress, maxAxialStress, maxTorsionalShear].every(Number.isFinite)) {
    throw new Error('Non-finite results in member ' + member.id + '. Check units and input magnitudes.');
  }
  return {
    id: member.id, length, localEndForces, maxBendingStation: station, maxBendingMoment: moment,
    maxBendingStress, axialStressFrom, axialStressTo, maxAxialStress, maxTorsionalShear, hoopStress,
    longitudinalPressureStress
  };
}

const DEFAULT_SUPPORT_STIFFNESS = 1e12; // N/m, effectively rigid against pipe flexibility
const MAX_SUPPORT_ITERATIONS = 100;

function unitVector(v) {
  const m = Math.hypot(...v);
  return v.map(x => x / m);
}

// Directional supports: one-way (resting) or bilateral, optional gap and Coulomb friction.
// A sticking support holds the pipe with a stiff tangential spring at its anchor point. When the
// holding force would exceed μ·|N| the support slides: the spring is removed and a friction force
// of μ·|N| acts against the slip. A slide that reverses relative to its anchor sticks again. The
// active set, slip direction and normal forces are iterated on the linear solver until settled.
function tangent(v, d) {
  const along = dot(v, d);
  return v.map((x, a) => x - along * d[a]);
}
const unitOf = v => { const m = Math.hypot(...v); return m > 0 ? v.map(x => x / m) : null; };

function solveWithSupports(K, f, free, prescribed, supports, positions) {
  if (!supports.length) return { u: solveDisplacements(K, f, free, prescribed), states: [], converged: true, iterations: 1 };
  // Gapped supports start open; contact supports start closed.
  const states = supports.map(s => ({ active: s.gap === 0, side: 1, sliding: false, anchor: [0, 0, 0], direction: null, normal: 0, flips: 0 }));
  let u, converged = false, iterations = 0;
  for (; iterations < MAX_SUPPORT_ITERATIONS && !converged; iterations++) {
    const Kt = K.map(row => Float64Array.from(row));
    const ft = Float64Array.from(f);
    supports.forEach((s, i) => {
      const st = states[i];
      if (!st.active) return;
      const base = 6 * positions.get(s.node);
      const { d, k, gap } = s;
      for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) Kt[base + a][base + b] += k * d[a] * d[b];
      // Normal force on the pipe along d: −k(δ − g·side) bilateral, −k(δ + g) one-way.
      const offset = s.oneWay ? -k * gap : k * gap * st.side;
      for (let a = 0; a < 3; a++) ft[base + a] += offset * d[a];
      if (s.friction > 0) {
        if (st.sliding) {
          const limit = s.friction * Math.abs(st.normal);
          for (let a = 0; a < 3; a++) ft[base + a] += limit * st.direction[a];
        } else {
          for (let a = 0; a < 3; a++) {
            for (let b = 0; b < 3; b++) Kt[base + a][base + b] += k * ((a === b ? 1 : 0) - d[a] * d[b]);
            ft[base + a] += k * st.anchor[a];
          }
        }
      }
    });
    try {
      u = solveDisplacements(Kt, ft, free, prescribed);
    } catch (error) {
      throw new Error('The line is unstable once supports lift off or slide. Add a guide, anchor or bilateral restraint. (' + error.message + ')');
    }
    converged = true;
    supports.forEach((s, i) => {
      const st = states[i];
      const base = 6 * positions.get(s.node);
      const disp = [u[base], u[base + 1], u[base + 2]];
      const delta = dot(disp, s.d);
      const wasActive = st.active, wasSliding = st.sliding, oldNormal = st.normal;
      const normal = st.active ? (s.oneWay ? -s.k * (delta + s.gap) : -s.k * (delta - s.gap * st.side)) : 0;
      const active = s.oneWay ? delta + s.gap < 0 : (s.gap === 0 || Math.abs(delta) > s.gap);
      if (!s.oneWay && s.gap > 0 && active) {
        const side = Math.sign(delta) || 1;
        if (side !== st.side) { st.side = side; converged = false; }
      }
      st.active = active;
      st.normal = active ? normal : 0;
      if (s.friction > 0) {
        const ut = tangent(disp, s.d);
        const limit = s.friction * Math.abs(st.normal);
        if (!active) {
          st.sliding = false;
          st.anchor = ut;
        } else if (!st.sliding) {
          const trial = ut.map((v, a) => -s.k * (v - st.anchor[a]));
          if (Math.hypot(...trial) > limit * (1 + 1e-9) && st.flips < 4) {
            st.sliding = true;
            st.direction = unitOf(trial);
          }
        } else {
          // Friction opposes slip measured from where sliding began.
          const against = unitOf(ut.map((v, a) => st.anchor[a] - v));
          if (!against || dot(against, st.direction) <= 0) {
            st.sliding = false;
            st.flips++;
          } else {
            const blended = unitOf(st.direction.map((v, a) => v + against[a]));
            if (1 - dot(blended, st.direction) > 1e-12) converged = false;
            st.direction = blended;
          }
        }
        if (st.sliding && Math.abs(st.normal - oldNormal) > 1e-9 * Math.max(1, Math.abs(st.normal))) converged = false;
      }
      if (active !== wasActive || st.sliding !== wasSliding) converged = false;
    });
  }
  return { u, states, converged, iterations };
}

// Force a support exerts on the pipe in global axes, from the converged state.
function supportForce(s, st, u, positions) {
  const base = 6 * positions.get(s.node);
  const disp = [u[base], u[base + 1], u[base + 2]];
  const delta = dot(disp, s.d);
  if (!st.active) return { normal: 0, friction: [0, 0, 0], total: [0, 0, 0], delta };
  const normal = s.oneWay ? -s.k * (delta + s.gap) : -s.k * (delta - s.gap * st.side);
  let friction = [0, 0, 0];
  if (s.friction > 0) {
    friction = st.sliding ? st.direction.map(v => s.friction * Math.abs(st.normal) * v)
      : tangent(disp, s.d).map((v, a) => -s.k * (v - st.anchor[a]));
  }
  return { normal, friction, total: s.d.map((v, a) => normal * v + friction[a]), delta };
}

// Thresholds above which linear small-displacement beam theory stops describing the line.
export const LIMITS = { rotation: 0.05, spanFraction: 0.02 };

// Advisories flag results that are arithmetically correct but physically doubtful. They never
// change a number: an engineer decides whether the assumption that produced them still holds.
function frameWarnings(model, loadCase, nodeResults, memberResults) {
  const warnings = [];
  const longest = Math.max(...memberResults.map(m => m.length));
  let rotation = { value: 0 }, translation = { value: 0 };
  for (const n of nodeResults) {
    const r = Math.hypot(...n.rotation), u = Math.hypot(...n.translation);
    if (r > rotation.value) rotation = { value: r, id: n.id };
    if (u > translation.value) translation = { value: u, id: n.id };
  }
  if (rotation.value > LIMITS.rotation || translation.value > LIMITS.spanFraction * longest) {
    warnings.push(`Large movement (${(translation.value * 1000).toPrecision(4)} mm at ${translation.id}, ` +
      `${rotation.value.toPrecision(3)} rad at ${rotation.id}). Small-displacement linear theory no longer applies; check loads, units and supports.`);
  }
  // A support that restrains vertical translation but is not an anchor is usually a resting support.
  const down = Math.sign(loadCase.gravity[2]);
  if (down < 0) {
    const byId = new Map(nodeResults.map(n => [n.id, n]));
    for (const node of model.nodes) {
      if (!node.restraints[2] || node.restraints.every(Boolean)) continue;
      const fz = byId.get(node.id).reactionForce[2];
      if (fz < -1e-6) {
        warnings.push(`Support ${node.id} pulls the pipe down with ${(-fz).toPrecision(4)} N. A resting support would lift off; ` +
          'model it as a guide or hold-down only if the hardware provides one.');
      }
    }
  }
  return warnings;
}

export function solveFrame(model, caseId) {
  validateModel(model);
  if (!model.cases.some(c => c.id === caseId)) throw new Error('Unknown structural case ' + caseId + '.');
  if (model.members.every(member => member.flexibleAssembly)) return solveDryFitUp(model, caseId);
  assertSupportedMembers(model, 'Structural analysis');
  const analysis = expandModel(model);
  const loadCase = analysis.cases.find(c => c.id === caseId);
  const design = model.design ?? {};
  const { nodes, members } = analysis;
  const positions = new Map(nodes.map((n, i) => [n.id, i]));
  const bySection = new Map(model.sections.map(s => [s.id, s]));
  const materials = new Map(model.sections.filter(s => s.material).map(s => [s.id, resolveMaterial(model, s.material)]));
  const strains = new Map(model.sections.map(s => [s.id, freeAxialStrain(s, loadCase, design, materials.get(s.id))]));
  const K = squareMatrix(6 * nodes.length);
  const f = new Float64Array(K.length);
  const elements = members.map(m => {
    const section = bySection.get(m.section);
    let flexibility = 1;
    if (m.bend) {
      const bend = analysis.bends.get(m.bend);
      flexibility = bendFactors({ outerDiameter: section.outerDiameter, thickness: bend.thickness, radius: bend.radius,
        flangedEnds: bend.flangedEnds, pressure: loadCase.pressure, modulus: section.youngModulus,
        stiffening: design.pressureStiffening === true }).k;
    }
    return makeElement(m, nodes, section, loadCase, positions.get(m.from), positions.get(m.to),
      { strain: strains.get(m.section), flexibility });
  });
  for (const el of elements) assemble(el, K, f);
  for (const load of loadCase.nodalLoads) {
    const offset = 6 * positions.get(load.node);
    [...load.force, ...load.moment].forEach((v, i) => { f[offset + i] += v; });
  }
  const free = [];
  nodes.forEach((node, i) => node.restraints.forEach((fixed, j) => {
    const dof = 6 * i + j;
    if (!fixed) {
      free.push(dof);
      K[dof][dof] += node.springs?.[j] ?? 0;
    }
  }));
  const prescribed = new Float64Array(K.length);
  for (const motion of loadCase.supportMotions ?? []) {
    prescribed.set([...motion.translation, ...motion.rotation], 6 * positions.get(motion.node));
  }
  const supports = nodes.flatMap(n => (n.supports ?? []).map((s, index) => ({
    node: n.id, index, d: unitVector(s.direction), oneWay: s.oneWay === true, gap: s.gap ?? 0,
    friction: s.friction ?? 0, k: s.stiffness ?? DEFAULT_SUPPORT_STIFFNESS,
  })));
  const { u, states, converged, iterations } = solveWithSupports(K, f, free, prescribed, supports, positions);
  const reactions = K.map((row, i) => dot(row, u) - f[i]);
  if (!u.every(Number.isFinite) || !reactions.every(Number.isFinite)) {
    throw new Error('Non-finite frame solution. Check input units and magnitudes.');
  }
  const supportResults = supports.map((s, i) => {
    const r = supportForce(s, states[i], u, positions);
    return { node: s.node, index: s.index, direction: s.d, oneWay: s.oneWay, gap: s.gap,
      status: !states[i].active ? 'open' : states[i].sliding ? 'sliding' : 'contact',
      normalForce: r.normal, frictionForce: r.friction, force: r.total, displacement: r.delta };
  });
  const supportTotals = new Map();
  for (const r of supportResults) {
    const sum = supportTotals.get(r.node) ?? [0, 0, 0];
    supportTotals.set(r.node, sum.map((v, a) => v + r.force[a]));
  }
  const vector = (arr, start) => Array.from(arr.slice(start, start + 3));
  const analysisNodes = nodes.map((n, i) => {
    const start = 6 * i;
    const r = n.restraints.map((fixed, j) => {
      if (fixed) return reactions[start + j];
      const stiffness = n.springs?.[j] ?? 0;
      return stiffness ? -stiffness * u[start + j] : 0;
    });
    const supported = supportTotals.get(n.id);
    if (supported) for (let a = 0; a < 3; a++) r[a] += supported[a];
    const row = { id: n.id, translation: vector(u, start), rotation: vector(u, start + 3),
      reactionForce: r.slice(0, 3), reactionMoment: r.slice(3) };
    if (n.bendOf) row.bendOf = n.bendOf;
    return row;
  });
  const byId = new Map(analysisNodes.map(n => [n.id, n]));
  // Report every user node in input order. A bend corner is virtual: it shows the arc midpoint.
  const nodeResults = model.nodes.map(n => {
    const bend = analysis.bends.get(n.id);
    if (!bend) return byId.get(n.id);
    const mid = byId.get(bend.middle);
    return { id: n.id, translation: mid.translation, rotation: mid.rotation, reactionForce: [0, 0, 0],
      reactionMoment: [0, 0, 0], virtual: true, representedBy: bend.middle };
  });
  const generated = analysisNodes.filter(n => n.bendOf);
  const memberResults = elements.map(el => {
    const row = memberResult(el, u, loadCase.pressure);
    if (el.member.bend) Object.assign(row, { bend: el.member.bend, flexibility: el.flexibility });
    return row;
  });
  const equilibrium = checkEquilibrium({ nodes, members, sections: model.sections }, loadCase, analysisNodes);
  const warnings = frameWarnings(model, loadCase, nodeResults.filter(n => !n.virtual), memberResults);
  for (const r of supportResults) {
    const s = supports.find(x => x.node === r.node && x.index === r.index);
    if (s.friction > 0 && r.status === 'contact' && Math.hypot(...r.frictionForce) > s.friction * Math.abs(r.normalForce) * (1 + 1e-6) + 1e-6) {
      warnings.push(`Support ${r.node} alternated between sticking and sliding; it is held at a friction force above μ·N. Treat its friction result as approximate.`);
    }
  }
  if (!converged) {
    warnings.push(`Support contact did not settle after ${iterations} iterations. Results reflect the last state; check gaps, friction and stability.`);
  }
  for (const [id, material] of materials) {
    if (Number.isFinite(loadCase.temperature) && Number.isFinite(material.minTemperature) && loadCase.temperature < material.minTemperature) {
      warnings.push(`Section ${id}: metal temperature ${loadCase.temperature} °C is below the ${material.id} minimum of ${material.minTemperature} °C. B31.3 323.2.2 impact testing applies.`);
    }
    const reference = material.modulus ? elasticModulus(material, design.installTemperature) : undefined;
    const section = bySection.get(id);
    if (reference && Math.abs(section.youngModulus - reference) > 0.05 * reference) {
      warnings.push(`Section ${id}: Young's modulus ${(section.youngModulus / 1e9).toPrecision(4)} GPa differs from ${material.id} at the installation temperature (${(reference / 1e9).toPrecision(4)} GPa).`);
    }
  }
  return {
    caseId, nodes: generated.length ? [...nodeResults, ...generated] : nodeResults, members: memberResults,
    ...(supports.length ? { supports: supportResults, supportIterations: iterations } : {}),
    stations: makeStations(elements, u, analysis),
    equilibrium, warnings,
  };
}

// Points where the code check evaluates stress: both ends of every member, and the interior peak
// of straight members. Moments are global vectors on the member at that end, so ranges between
// cases can be formed by subtraction before resolving into in-plane, out-of-plane and torsion.
function makeStations(elements, u, analysis) {
  const tangentOf = new Map();
  for (const bend of analysis.bends.values()) {
    tangentOf.set(bend.chain[0], bend.node);
    tangentOf.set(bend.chain.at(-1), bend.node);
  }
  const stations = [];
  for (const el of elements) {
    const { member, axes } = el;
    const localU = [];
    for (let i = 0; i < 12; i += 3) {
      const g = el.dofs.slice(i, i + 3).map(d => u[d]);
      localU.push(...axes.map(axis => dot(axis, g)));
    }
    const p = el.stiffness.map((row, i) => dot(row, localU) - el.force[i]);
    const toGlobal = v => [0, 1, 2].map(a => axes[0][a] * v[0] + axes[1][a] * v[1] + axes[2][a] * v[2]);
    const parent = member.bend ?? member.id;
    for (const [end, node, offset, sign] of [['from', member.from, 0, -1], ['to', member.to, 6, 1]]) {
      let fitting = { kind: 'none' };
      if (member.bend) fitting = { kind: 'bend', bend: member.bend };
      else if (tangentOf.has(node)) fitting = { kind: 'bend', bend: tangentOf.get(node) };
      else if (analysis.tees.has(node)) fitting = { kind: 'tee', tee: node, branch: analysis.tees.get(node).branch === member.id };
      else if (analysis.points.has(node)) fitting = { kind: 'point', node };
      // Internal actions of the member at the cut, in the sense of the member's own axis.
      stations.push({ id: member.id + '@' + node, member: member.id, parent, node, end, section: member.section,
        axis: axes[0], moment: toGlobal(p.slice(offset + 3, offset + 6).map(v => sign * v)),
        axial: sign * p[offset], fitting });
    }
    if (!member.bend) {
      const { moment, station } = peakBending(p, el.q, el.length);
      if (station > 0 && station < 1) {
        stations.push({ id: member.id + '@' + (station * el.length).toFixed(4) + 'm', member: member.id, parent, node: null,
          end: 'interior', at: station * el.length, section: member.section, axis: axes[0],
          bendingMagnitude: moment, torque: Math.abs(p[3]), axial: -p[0] + (p[6] + p[0]) * station, fitting: { kind: 'none' } });
      }
    }
  }
  return stations;
}
