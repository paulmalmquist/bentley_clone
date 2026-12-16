import { validateModel } from './model.js';
import { assertSupportedMembers } from './flex-scope.js';

const GRAVITY = 9.80665; // m/s²

function finite(value, label) {
  if (!Number.isFinite(value)) throw new Error(`${label} must be finite.`);
  return value;
}

function checkProperties(data) {
  if (!data) {
    throw new Error('Define hydraulics with a source, fluid properties, and demand list before solving.');
  }
  for (const key of ['density', 'dynamicViscosity']) {
    if (data[key] <= 0) throw new Error(`${key} must be positive.`);
  }
  if (data.roughness < 0) {
    throw new Error('Absolute roughness must be nonnegative.');
  }
}

function readValues(rows, idKey, valueKey, label) {
  const values = new Map();
  for (const row of rows) {
    const id = row[idKey];
    if (values.has(id)) throw new Error(`Duplicate ${label} entry for ${id}.`);
    const value = row[valueKey];
    if (value < 0) throw new Error(`${label} at ${id} must be nonnegative.`);
    values.set(id, value);
  }
  return values;
}

// Parents precede children in order. Reversing that order accumulates demands at branches.
function rootTree(nodes, members, source) {
  const adjacent = new Map(nodes.map(({ id }) => [id, []]));
  for (const member of members) {
    adjacent.get(member.from).push({ id: member.to, member });
    adjacent.get(member.to).push({ id: member.from, member });
  }
  const order = [source];
  const parent = new Map([[source, null]]);
  for (let i = 0; i < order.length; i++) {
    const id = order[i];
    for (const edge of adjacent.get(id)) {
      if (edge.member === parent.get(id)?.member) continue;
      if (parent.has(edge.id)) throw new Error(`Hydraulic loop at ${edge.member.id}. Use a single-source tree.`);
      parent.set(edge.id, { id, member: edge.member });
      order.push(edge.id);
    }
  }
  if (order.length !== nodes.length) throw new Error('All hydraulic nodes must be connected to the source.');
  return { order, parent };
}

function turbulentFactor(reynolds, relativeRoughness) {
  const term = relativeRoughness / 3.7 + 5.74 / reynolds ** 0.9;
  return 0.25 / Math.log10(term) ** 2;
}

function friction(reynolds, relativeRoughness) {
  if (reynolds === 0) return { regime: 'stagnant', frictionFactor: 0 };
  if (reynolds <= 2000) return { regime: 'laminar', frictionFactor: 64 / reynolds };
  if (reynolds >= 4000) return { regime: 'turbulent', frictionFactor: turbulentFactor(reynolds, relativeRoughness) };
  const weight = (reynolds - 2000) / 2000;
  const frictionFactor = (1 - weight) * (64 / 2000) + weight * turbulentFactor(4000, relativeRoughness);
  return { regime: 'transitional', frictionFactor };
}

function memberLoss(member, from, to, section, flow, minorLoss, data) {
  const diameter = section.outerDiameter - 2 * section.wallThickness;
  if (data.roughness >= diameter) throw new Error(`Absolute roughness must be smaller than the bore of ${member.id}.`);
  const length = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
  const area = finite(Math.PI * diameter ** 2 / 4, `Bore area on ${member.id}`);
  const velocity = finite(flow / area, `Velocity on ${member.id}`);
  const reynolds = finite(data.density * Math.abs(velocity) * diameter / data.dynamicViscosity, `Reynolds number on ${member.id}`);
  const { regime, frictionFactor } = friction(reynolds, data.roughness / diameter);
  finite(frictionFactor, `Darcy friction factor on ${member.id}`);
  const speedHead = velocity ** 2 / (2 * GRAVITY);
  const frictionHeadLoss = frictionFactor * (length / diameter) * speedHead;
  const minorHeadLoss = minorLoss * speedHead;
  const headLoss = finite(frictionHeadLoss + minorHeadLoss, `Head loss on ${member.id}`);
  return { id: member.id, flow, velocity, reynolds, frictionFactor, regime, frictionHeadLoss, minorHeadLoss, headLoss };
}

export function solveHydraulics(model) {
  validateModel(model);
  const data = model.hydraulics;
  checkProperties(data);
  assertSupportedMembers(model, 'Hydraulic analysis');
  const nodes = new Map(model.nodes.map(node => [node.id, node]));
  const sections = new Map(model.sections.map(section => [section.id, section]));
  const demands = readValues(data.demands, 'node', 'flow', 'Demand');
  const losses = readValues(data.minorLosses, 'member', 'k', 'Minor loss');
  const { order, parent } = rootTree(model.nodes, model.members, data.sourceNode);
  const subtree = new Map(order.map(id => [id, demands.get(id) ?? 0]));
  for (let i = order.length - 1; i > 0; i--) {
    const child = order[i];
    const upstream = parent.get(child).id;
    subtree.set(upstream, finite(subtree.get(upstream) + subtree.get(child), `Total demand at ${upstream}`));
  }

  const unitWeight = finite(data.density * GRAVITY, 'Fluid specific weight');
  const pressure = new Map([[data.sourceNode, data.sourcePressure]]);
  const results = new Map();
  const warnings = [];
  for (const id of order.slice(1)) {
    const { id: upstream, member } = parent.get(id);
    const upstreamNode = nodes.get(upstream);
    const downstreamNode = nodes.get(id);
    const magnitude = subtree.get(id);
    // Positive flow follows the user's declared member direction.
    const flow = member.from === upstream || magnitude === 0 ? magnitude : -magnitude;
    const result = memberLoss(member, upstreamNode, downstreamNode, sections.get(member.section), flow, losses.get(member.id) ?? 0, data);
    const elevationDrop = upstreamNode.z - downstreamNode.z;
    const gauge = finite(pressure.get(upstream) + unitWeight * (elevationDrop - result.headLoss), `Gauge pressure at ${id}`);
    pressure.set(id, gauge);
    results.set(member.id, result);
    if (result.regime === 'transitional') warnings.push(`Member ${member.id} uses an interpolated transition friction factor.`);
  }
  const nodeResults = model.nodes.map(({ id, z }) => {
    const gauge = pressure.get(id);
    if (gauge < 0) warnings.push(`Node ${id} has negative gauge pressure under the prescribed withdrawals. Check supply conditions.`);
    const hydraulicHead = finite(z + gauge / unitWeight, `Hydraulic head at ${id}`);
    return { id, pressure: gauge, elevation: z, hydraulicHead, demand: demands.get(id) ?? 0 };
  });
  return {
    sourceNode: data.sourceNode,
    sourceFlow: subtree.get(data.sourceNode),
    nodes: nodeResults,
    members: model.members.map(member => results.get(member.id)),
    warnings
  };
}
