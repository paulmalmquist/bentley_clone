import { validateModel } from './model.js';

const coordinates = ['x', 'y', 'z'];
const supplierFields = ['manufacturer', 'partNumber', 'datasheet', 'revision', 'installationLength',
  'axialStiffness', 'axialTravelRange'];

function checkCase(loadCase, installTemperature, fail) {
  if (loadCase.pressure !== 0) fail('pressure must be zero');
  if (loadCase.fluidDensity !== 0) fail('fluidDensity must be zero for an empty fixture');
  if (loadCase.gravity.some(value => value !== 0)) fail('gravity must be zero');
  if (loadCase.deltaTemperature !== 0) fail('deltaTemperature must be zero');
  if ([loadCase.temperature, installTemperature].some(value => value !== undefined && value !== 20)) {
    fail('temperature and installTemperature must be 20 °C when specified');
  }
}

// Sorting along the global axis gives each member a physical left and right end,
// independent of how users order the nodes or draw a member's from/to endpoints.
function fixtureChain(model, fail) {
  const first = model.nodes[0];
  const varying = coordinates.filter(key => model.nodes.some(node => node[key] !== first[key]));
  if (varying.length !== 1) fail('the fixture must be collinear along one global Cartesian axis');
  const [key] = varying;
  const axis = coordinates.indexOf(key);
  const nodes = [...model.nodes].sort((a, b) => a[key] - b[key]);
  const index = new Map(nodes.map((node, i) => [node.id, i]));
  const spans = new Array(nodes.length - 1);
  if (model.members.length !== spans.length) fail('members must form one connected, unbranched chain');

  for (const [i, node] of nodes.entries()) {
    if (i && node[key] === nodes[i - 1][key]) fail('collinear fixture nodes must have distinct positions');
    if (node.bend || node.fitting) fail('unsupported bend or fitting at ' + node.id);
    if (node.supports || node.springs?.some(k => k !== 0)) fail('unsupported directional support or ground spring at ' + node.id);
    if (node.restraints.some((fixed, dof) => dof !== axis && !fixed)) {
      fail('all transverse translations and rotations must be restrained at ' + node.id);
    }
  }
  for (const member of model.members) {
    const { flexibleAssembly: record, id } = member;
    if (!record) fail('member ' + id + ' requires a bellows or hose supplier record');
    if (record.restraint !== 'unrestrained') fail('member ' + id + ' must explicitly specify unrestrained');
    for (const field of supplierFields) {
      if (!Object.hasOwn(record, field)) fail('member ' + id + ' requires supplier field ' + field);
    }
    const from = index.get(member.from), to = index.get(member.to);
    const left = Math.min(from, to), right = Math.max(from, to);
    if (right !== left + 1 || spans[left]) fail('member ' + id + ' must connect adjacent nodes of one unbranched chain');
    const length = nodes[right][key] - nodes[left][key];
    if (Math.abs(length - record.installationLength) > 1e-6 * record.installationLength) {
      fail('member ' + id + ' installationLength differs from its fixture span');
    }
    spans[left] = member;
  }
  return { key, axis, nodes, spans, index };
}

function axialInputs(loadCase, axis, nodes, index, fail) {
  const loads = new Array(nodes.length).fill(0);
  const displacement = new Array(nodes.length).fill(0);
  for (const load of loadCase.nodalLoads) {
    if (load.force.some((value, i) => i !== axis && value !== 0) || load.moment.some(value => value !== 0)) {
      fail('only axial nodal forces are supported at ' + load.node + ' (no transverse loads or moments)');
    }
    loads[index.get(load.node)] = load.force[axis];
  }
  for (const motion of loadCase.supportMotions ?? []) {
    if (motion.translation.some((value, i) => i !== axis && value !== 0) || motion.rotation.some(value => value !== 0)) {
      fail('only axial support motion is supported at ' + motion.node + ' (no transverse motion or rotation)');
    }
    displacement[index.get(motion.node)] = motion.translation[axis];
  }
  return { loads, displacement };
}

// Between prescribed displacements, equilibrium gives T[i] = T[left] - P[i],
// where P is the sum of intervening nodal loads. Solve for T[left] by enforcing
// sum(T[i]/k[i]) = u[right]-u[left]. Scale compliances by the softest rate.
function anchoredSpan(left, right, rates, loads, displacement, tension) {
  const scale = Math.min(...rates.slice(left, right));
  let cumulativeLoad = 0, weightedLoad = 0, totalWeight = 0;
  for (let i = left; i < right; i++) {
    if (i > left) cumulativeLoad += loads[i];
    const weight = scale / rates[i];
    weightedLoad += weight * cumulativeLoad;
    totalWeight += weight;
    tension[i] = -cumulativeLoad;
  }
  const meanLoad = weightedLoad / totalWeight;
  const travel = displacement[right] - displacement[left];
  // Divide the larger factor first to preserve subnormal rates or tiny motions.
  const travelForce = scale < Math.abs(travel)
    ? (travel / totalWeight) * scale
    : travel * (scale / totalWeight);
  const endLoad = travelForce + meanLoad;
  for (let i = left; i < right; i++) {
    tension[i] += endLoad;
    if (i + 1 < right) displacement[i + 1] = displacement[i] + tension[i] / rates[i];
  }
}

export function solveDryFitUp(model, caseId) {
  validateModel(model);
  const fail = message => { throw new Error('Flexible assembly dry fit-up case "' + caseId + '": ' + message); };
  const loadCase = model.cases.find(entry => entry.id === caseId);
  if (!loadCase) fail('unknown load case');
  checkCase(loadCase, model.design?.installTemperature, fail);
  const { key, axis, nodes, spans, index } = fixtureChain(model, fail);
  const { loads, displacement } = axialInputs(loadCase, axis, nodes, index, fail);
  const anchors = nodes.flatMap((node, i) => node.restraints[axis] ? [i] : []);
  if (!anchors.length) fail('at least one axial restraint is required as a displacement datum');

  const rates = spans.map(member => member.flexibleAssembly.axialStiffness);
  const tension = new Array(spans.length);
  const first = anchors[0], last = anchors.at(-1);
  // Free ends have zero exterior traction. March inwards for forces, then
  // outwards from the datum for displacements on each free overhang.
  let endLoad = 0;
  for (let i = 0; i < first; i++) {
    endLoad -= loads[i];
    tension[i] = endLoad;
  }
  for (let i = first - 1; i >= 0; i--) displacement[i] = displacement[i + 1] - tension[i] / rates[i];
  endLoad = 0;
  for (let i = spans.length - 1; i >= last; i--) {
    endLoad += loads[i + 1];
    tension[i] = endLoad;
  }
  for (let i = last; i < spans.length; i++) displacement[i + 1] = displacement[i] + tension[i] / rates[i];
  for (let i = 1; i < anchors.length; i++) {
    anchoredSpan(anchors[i - 1], anchors[i], rates, loads, displacement, tension);
  }

  const memberRows = new Map();
  for (const [i, member] of spans.entries()) {
    const { id, from, to, flexibleAssembly: record } = member;
    const axialForce = tension[i], extension = axialForce / rates[i];
    const motion = displacement[i + 1] - displacement[i];
    const finalLength = record.installationLength + extension;
    const fixtureSpan = (nodes[i + 1][key] - nodes[i][key]) + extension;
    if (![axialForce, extension, motion, finalLength, fixtureSpan].every(Number.isFinite) ||
        finalLength <= 0 || fixtureSpan <= 0) {
      fail('member ' + id + ' exceeds the physical length or finite numeric range');
    }
    // Verify compatibility before reporting. Large rigid offsets can otherwise
    // erase all significant digits of a small relative movement.
    const scale = Math.max(Math.abs(extension), Math.abs(motion));
    const roundoff = 8 * Number.EPSILON * Math.max(Math.abs(displacement[i]), Math.abs(displacement[i + 1]));
    if ((motion === 0 && extension !== 0) || Math.abs(extension - motion) > 1e-10 * scale + roundoff ||
        (axialForce !== 0 && extension === 0)) {
      fail('member ' + id + ' displacement compatibility exceeds numeric precision');
    }
    const [min, max] = record.axialTravelRange;
    const lowerTol = 16 * Number.EPSILON * Math.max(Math.abs(extension), Math.abs(min));
    const upperTol = 16 * Number.EPSILON * Math.max(Math.abs(extension), Math.abs(max));
    if (extension < min - lowerTol || extension > max + upperTol) {
      fail('member ' + id + ' extension is outside its supplier axialTravelRange');
    }
    memberRows.set(id, { id, from, to, extension, axialForce, axialStiffness: rates[i] });
  }

  const reactions = [];
  let forceResidual = 0, forceScale = 0;
  for (const [i, node] of nodes.entries()) {
    const left = tension[i - 1] ?? 0, right = tension[i] ?? 0;
    const imbalance = (left - right) - loads[i];
    const localScale = Math.max(Math.abs(left), Math.abs(right), Math.abs(loads[i]));
    if (!Number.isFinite(imbalance) || (!node.restraints[axis] && Math.abs(imbalance) > 1e-12 * localScale)) {
      fail('force balance exceeds numeric precision at ' + node.id);
    }
    reactions[i] = node.restraints[axis] ? imbalance : 0;
    forceResidual += reactions[i] + loads[i];
    forceScale = Math.max(forceScale, Math.abs(reactions[i]), Math.abs(loads[i]));
  }
  if (!Number.isFinite(forceResidual) || Math.abs(forceResidual) > 1e-12 * forceScale * nodes.length) {
    fail('global force balance exceeds numeric precision');
  }
  return {
    kind: 'dry-axial-fit-up', caseId, axis: key.toUpperCase(), forceResidual,
    nodes: model.nodes.map(({ id }) => ({ id, displacement: displacement[index.get(id)], reaction: reactions[index.get(id)] })),
    members: model.members.map(({ id }) => memberRows.get(id)),
  };
}
