import { solveHydraulics } from './hydraulics.js';

// Keep original, case-sensitive IDs in ASCII comments. INP identifiers are aliases
// because EPANET identifiers are case-insensitive and limited to 31 characters.
function quotedId(id) {
  return JSON.stringify(id).replace(/[;\[\]\u007f-\uffff]/g, char => {
    return '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0');
  });
}

function number(value) {
  if (!Number.isFinite(value)) throw new Error('An EPANET unit conversion exceeded the numeric range.');
  return String(value);
}

export function makeEpanetInput(model) {
  const result = solveHydraulics(model);
  const data = model.hydraulics;
  const nodes = new Map(model.nodes.map((n, i) => [n.id, { ...n, alias: 'J' + (i + 1) }]));
  const reservoir = nodes.get(data.sourceNode);
  const demands = new Map(data.demands.map(demand => [demand.node, demand.flow]));
  if (demands.get(data.sourceNode) > 0) {
    throw new Error('EPANET reservoirs cannot carry the local withdrawal at the source. Move it to a modeled junction to export.');
  }
  const sections = new Map(model.sections.map(section => [section.id, section]));
  const losses = new Map(data.minorLosses.map(loss => [loss.member, loss.k]));
  const sourceHead = result.nodes.find(n => n.id === data.sourceNode).hydraulicHead;
  const nu = data.dynamicViscosity / data.density;
  const viscosityMultiplier = nu / (1.1e-5 * 0.3048 ** 2);
  // v2.2 interprets very small VISCOSITY values as absolute SI viscosities.
  const viscosity = viscosityMultiplier > 1e-3 ? viscosityMultiplier : nu;
  if (!(viscosity > 0)) throw new Error('Kinematic viscosity is too small for EPANET export.');

  const lines = ['[TITLE]', 'Single-source steady hydraulic network', ''];
  for (const node of nodes.values()) lines.push(`; NODE ${node.alias} ${quotedId(node.id)}`);
  for (const [i, member] of model.members.entries()) lines.push(`; PIPE P${i + 1} ${quotedId(member.id)}`);
  lines.push('', '[JUNCTIONS]', '; ID   Elevation(m)   Demand(L/s)');
  for (const node of nodes.values()) {
    if (node !== reservoir) lines.push([node.alias, number(node.z), number((demands.get(node.id) ?? 0) * 1000)].join(' '));
  }
  lines.push('', '[RESERVOIRS]', '; ID   Hydraulic head(m)', `${reservoir.alias} ${number(sourceHead)}`);
  lines.push('', '[PIPES]', '; ID   From   To   Length(m)   Bore(mm)   Roughness(mm)   K   Status');
  for (const [i, member] of model.members.entries()) {
    const from = nodes.get(member.from);
    const to = nodes.get(member.to);
    const length = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
    const section = sections.get(member.section);
    const bore = section.outerDiameter - 2 * section.wallThickness;
    lines.push(['P' + (i + 1), from.alias, to.alias, number(length), number(bore * 1000),
      number(data.roughness * 1000), number(losses.get(member.id) ?? 0), 'OPEN'].join(' '));
  }
  lines.push('', '[COORDINATES]');
  for (const node of nodes.values()) lines.push(`${node.alias} ${number(node.x)} ${number(node.y)}`);
  lines.push('', '[OPTIONS]', 'UNITS LPS', 'HEADLOSS D-W', 'DEMAND MODEL DDA', 'ACCURACY 0.00001',
    'SPECIFIC GRAVITY ' + number(data.density / 1000), 'VISCOSITY ' + number(viscosity),
    '', '[TIMES]', 'DURATION 0', '', '[REPORT]', 'NODES ALL', 'LINKS ALL', 'DEMAND NO', 'PRESSURE NO',
    'VELOCITY NO', 'HEADLOSS NO', 'HEAD PRECISION 6', 'FLOW PRECISION 6', 'PAGE 0', '', '[END]', '');
  return lines.join('\n');
}
