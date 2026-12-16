import { validateModel } from './model.js';
import { checkEquilibrium } from './equilibrium.js';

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

function makeElement(member, nodes, section, loadCase, startIndex, endIndex) {
  const { length, axes } = localAxes(nodes[startIndex], nodes[endIndex]);
  const { outerDiameter: od, wallThickness: t, youngModulus: E } = section;
  const bore = od - 2 * t;
  // Factored differences retain accuracy for thin annuli.
  const area = Math.PI * t * (od - t);
  const inertia = area * (od * od + bore * bore) / 16;
  const fluidArea = Math.PI * bore * bore / 4;
  const perLength = section.density * area + loadCase.fluidDensity * fluidArea;
  const q = axes.map(axis => perLength * dot(axis, loadCase.gravity));
  const axialThermalForce = E * area * section.thermalExpansion * loadCase.deltaTemperature;
  const force = new Float64Array(12);
  for (let j = 0; j < 3; j++) force[j] = force[j + 6] = q[j] * length / 2;
  force[0] -= axialThermalForce;
  force[6] += axialThermalForce;
  force[4] = -q[2] * length ** 2 / 12;
  force[10] = -force[4];
  force[5] = q[1] * length ** 2 / 12;
  force[11] = -force[5];
  const G = E / (2 * (1 + section.poissonRatio));
  const stiffness = elementStiffness(length, E * area, 2 * G * inertia, E * inertia);
  const dofs = Array.from({ length: 12 }, (_, i) => 6 * (i < 6 ? startIndex : endIndex) + i % 6);
  return { member, section, bore, area, inertia, length, axes, q, dofs, stiffness, force };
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
    for (const [i, node] of model.nodes.entries()) {
      if (!node.restraints[2] || node.restraints.every(Boolean)) continue;
      const fz = nodeResults[i].reactionForce[2];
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
  const { nodes, members, sections } = model;
  const loadCase = model.cases.find(c => c.id === caseId);
  if (!loadCase) throw new Error('Unknown structural case ' + caseId + '.');
  const positions = new Map(nodes.map((n, i) => [n.id, i]));
  const bySection = new Map(sections.map(s => [s.id, s]));
  const K = squareMatrix(6 * nodes.length);
  const f = new Float64Array(K.length);
  const elements = members.map(m => makeElement(m, nodes, bySection.get(m.section), loadCase, positions.get(m.from), positions.get(m.to)));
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
  const u = solveDisplacements(K, f, free, prescribed);
  const reactions = K.map((row, i) => dot(row, u) - f[i]);
  if (!u.every(Number.isFinite) || !reactions.every(Number.isFinite)) {
    throw new Error('Non-finite frame solution. Check input units and magnitudes.');
  }
  const vector = (arr, start) => Array.from(arr.slice(start, start + 3));
  const nodeResults = nodes.map((n, i) => {
    const start = 6 * i;
    const r = n.restraints.map((fixed, j) => {
      if (fixed) return reactions[start + j];
      const stiffness = n.springs?.[j] ?? 0;
      return stiffness ? -stiffness * u[start + j] : 0;
    });
    return {
      id: n.id, translation: vector(u, start), rotation: vector(u, start + 3),
      reactionForce: r.slice(0, 3), reactionMoment: r.slice(3),
    };
  });
  const memberResults = elements.map(el => memberResult(el, u, loadCase.pressure));
  return {
    caseId, nodes: nodeResults, members: memberResults,
    equilibrium: checkEquilibrium(model, loadCase, nodeResults),
    warnings: frameWarnings(model, loadCase, nodeResults, memberResults),
  };
}
