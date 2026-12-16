// Shared input contract. All dimensions, loads and material properties use SI; temperatures in °C.
import { MATERIALS } from './materials.js';
import { FITTING_TYPES } from './fittings.js';

const MAX_NODES = 100;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/u;

function fail(path, reason) {
  throw new Error(`${path}: ${reason}`);
}

// Check the keys at every level so misspelled loads and unsupported physics fail visibly.
function record(value, path, required, optional = []) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    fail(path, 'expected an object');
  }
  for (const key of Object.keys(value)) {
    if (!required.includes(key) && !optional.includes(key)) {
      fail(`${path}.${key}`, 'unsupported field');
    }
  }
  for (const key of required) {
    if (!Object.hasOwn(value, key)) fail(`${path}.${key}`, 'required field is missing');
  }
}

function array(value, path, min, max) {
  if (!Array.isArray(value) || value.length < min || value.length > max) {
    fail(path, min === max ? `expected an array of length ${min}` : `expected an array with ${min} to ${max} entries`);
  }
}

function label(value, path, limit) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit || CONTROL_CHARACTERS.test(value)) {
    fail(path, `expected nonempty text of at most ${limit} characters without control characters`);
  }
}

function identifier(value, path) {
  label(value, path, 64);
  if (value !== value.trim()) fail(path, 'remove leading and trailing whitespace from the ID');
}

function finite(value, path) {
  if (!Number.isFinite(value)) fail(path, 'expected a finite number');
}

function positive(value, path) {
  finite(value, path);
  if (value <= 0) fail(path, 'must be greater than zero');
}

function nonnegative(value, path) {
  finite(value, path);
  if (value < 0) fail(path, 'must be nonnegative');
}

function vector(value, path) {
  array(value, path, 3, 3);
  for (let i = 0; i < 3; i++) finite(value[i], `${path}[${i}]`);
}

function foreignKey(value, path, entries) {
  identifier(value, path);
  if (!entries.has(value)) fail(path, `unknown reference "${value}"`);
}

function entityList(items, path, limit, fields, validateEntry, optionalFields = []) {
  array(items, path, 1, limit);
  const byId = new Map();
  for (const [i, item] of items.entries()) {
    const itemPath = `${path}[${i}]`;
    record(item, itemPath, ['id', ...fields], optionalFields);
    identifier(item.id, `${itemPath}.id`);
    if (byId.has(item.id)) fail(`${itemPath}.id`, `duplicate ID "${item.id}"`);
    validateEntry(item, itemPath);
    byId.set(item.id, item);
  }
  return byId;
}

function checkNode(node, path) {
  for (const axis of ['x', 'y', 'z']) finite(node[axis], `${path}.${axis}`);
  array(node.restraints, `${path}.restraints`, 6, 6);
  for (let i = 0; i < 6; i++) {
    if (typeof node.restraints[i] !== 'boolean') fail(`${path}.restraints[${i}]`, 'expected true or false');
  }
  if (Object.hasOwn(node, 'springs')) {
    array(node.springs, `${path}.springs`, 6, 6);
    for (let i = 0; i < 6; i++) {
      const springPath = `${path}.springs[${i}]`;
      nonnegative(node.springs[i], springPath);
      if (node.springs[i] > 0 && node.restraints[i]) fail(springPath, 'spring conflicts with a fixed restraint on this DOF');
    }
  }
  if (Object.hasOwn(node, 'bend')) {
    const bend = node.bend, p = `${path}.bend`;
    record(bend, p, ['radius'], ['segments', 'flangedEnds', 'thickness']);
    positive(bend.radius, `${p}.radius`);
    if (Object.hasOwn(bend, 'segments') && !(Number.isInteger(bend.segments) && bend.segments >= 2 && bend.segments <= 36)) {
      fail(`${p}.segments`, 'expected an integer from 2 to 36');
    }
    if (Object.hasOwn(bend, 'flangedEnds') && ![0, 1, 2].includes(bend.flangedEnds)) fail(`${p}.flangedEnds`, 'expected 0, 1 or 2');
    if (Object.hasOwn(bend, 'thickness')) positive(bend.thickness, `${p}.thickness`);
  }
  if (Object.hasOwn(node, 'fitting')) {
    const f = node.fitting, p = `${path}.fitting`;
    record(f, p, ['type'], ['padThickness', 'mismatch', 'coneAngle']);
    if (!FITTING_TYPES.includes(f.type)) fail(`${p}.type`, `expected one of ${FITTING_TYPES.join(', ')}`);
    for (const key of ['padThickness', 'mismatch']) if (Object.hasOwn(f, key)) nonnegative(f[key], `${p}.${key}`);
    if (f.type === 'reducer' || Object.hasOwn(f, 'coneAngle')) {
      finite(f.coneAngle, `${p}.coneAngle`);
      if (!(f.coneAngle > 0 && f.coneAngle <= 60)) fail(`${p}.coneAngle`, 'expected a cone angle above 0 and at most 60 degrees');
    }
  }
  if (Object.hasOwn(node, 'supports')) {
    array(node.supports, `${path}.supports`, 1, 6);
    if (node.restraints.some(Boolean) || node.springs?.some(k => k > 0)) {
      fail(`${path}.supports`, 'a node with directional supports cannot also have fixed restraints or ground springs');
    }
    for (const [i, support] of node.supports.entries()) {
      const p = `${path}.supports[${i}]`;
      record(support, p, ['direction'], ['oneWay', 'gap', 'friction', 'stiffness']);
      vector(support.direction, `${p}.direction`);
      if (!(Math.hypot(...support.direction) > 0)) fail(`${p}.direction`, 'must be a nonzero vector');
      if (Object.hasOwn(support, 'oneWay') && typeof support.oneWay !== 'boolean') fail(`${p}.oneWay`, 'expected true or false');
      for (const key of ['gap', 'friction']) if (Object.hasOwn(support, key)) nonnegative(support[key], `${p}.${key}`);
      if (Object.hasOwn(support, 'stiffness')) positive(support.stiffness, `${p}.stiffness`);
    }
  }
}

const sectionFields = ['outerDiameter', 'wallThickness', 'youngModulus', 'poissonRatio', 'density', 'thermalExpansion'];

function checkFlexibleAssembly(assembly, path) {
  const textLimits = { manufacturer: 160, partNumber: 160, datasheet: 1024, revision: 160 };
  const quantities = ['installationLength', 'axialStiffness', 'lateralStiffness', 'angularStiffness', 'effectiveArea'];
  record(assembly, path, ['kind'], [...Object.keys(textLimits), ...quantities, 'restraint', 'axialTravelRange']);
  if (!['bellows', 'hose'].includes(assembly.kind)) fail(`${path}.kind`, 'expected bellows or hose');
  for (const [key, limit] of Object.entries(textLimits)) {
    if (Object.hasOwn(assembly, key)) label(assembly[key], `${path}.${key}`, limit);
  }
  // Omit an unknown supplier value. Zero must never become an inferred catalogue rate.
  for (const key of quantities) {
    if (Object.hasOwn(assembly, key)) positive(assembly[key], `${path}.${key}`);
  }
  if (Object.hasOwn(assembly, 'axialTravelRange')) {
    const rangePath = `${path}.axialTravelRange`;
    array(assembly.axialTravelRange, rangePath, 2, 2);
    const [min, max] = assembly.axialTravelRange;
    finite(min, `${rangePath}[0]`);
    finite(max, `${rangePath}[1]`);
    if (min > 0 || max < 0 || min >= max) {
      fail(rangePath, 'minimum and maximum travel must include zero and have positive span');
    }
  }
  if (Object.hasOwn(assembly, 'restraint') && !['unrestrained', 'tied', 'unknown'].includes(assembly.restraint)) {
    fail(`${path}.restraint`, 'expected unrestrained, tied or unknown');
  }
}

function table(rows, path) {
  array(rows, path, 2, 200);
  for (const [i, row] of rows.entries()) {
    array(row, `${path}[${i}]`, 2, 2);
    finite(row[0], `${path}[${i}][0]`);
    finite(row[1], `${path}[${i}][1]`);
    if (i && !(row[0] > rows[i - 1][0])) fail(`${path}[${i}][0]`, 'temperatures must increase');
  }
}

function checkMaterial(material, path) {
  if (Object.hasOwn(material, 'base') && !Object.hasOwn(MATERIALS, material.base)) {
    fail(`${path}.base`, `unknown library material "${material.base}"`);
  }
  if (Object.hasOwn(material, 'name')) label(material.name, `${path}.name`, 160);
  for (const key of ['modulus', 'thermalStrain', 'allowable']) if (Object.hasOwn(material, key)) table(material[key], `${path}.${key}`);
  if (Object.hasOwn(material, 'minTemperature')) finite(material.minTemperature, `${path}.minTemperature`);
  if (!material.base && !material.allowable) fail(path, 'a material without a library base needs an allowable stress table');
}

function checkSection(section, path) {
  for (const key of ['outerDiameter', 'wallThickness', 'youngModulus', 'density']) positive(section[key], `${path}.${key}`);
  if (section.wallThickness >= section.outerDiameter / 2) fail(`${path}.wallThickness`, 'must leave a positive inside diameter');
  finite(section.poissonRatio, `${path}.poissonRatio`);
  if (section.poissonRatio <= -1 || section.poissonRatio >= 0.5) fail(`${path}.poissonRatio`, 'must be between −1 and 0.5 (exclusive)');
  finite(section.thermalExpansion, `${path}.thermalExpansion`);
  if (Object.hasOwn(section, 'corrosionAllowance')) {
    nonnegative(section.corrosionAllowance, `${path}.corrosionAllowance`);
    if (section.corrosionAllowance >= section.wallThickness) fail(`${path}.corrosionAllowance`, 'must be less than the wall thickness');
  }
  if (Object.hasOwn(section, 'millTolerance')) {
    finite(section.millTolerance, `${path}.millTolerance`);
    if (!(section.millTolerance >= 0 && section.millTolerance < 0.5)) fail(`${path}.millTolerance`, 'expected a fraction from 0 to below 0.5');
  }
  for (const key of ['jointFactor', 'weldStrengthFactor']) {
    if (Object.hasOwn(section, key)) {
      finite(section[key], `${path}.${key}`);
      if (!(section[key] > 0 && section[key] <= 1)) fail(`${path}.${key}`, 'expected a factor above 0 and at most 1');
    }
  }
}

const CHECK_FIELDS = {
  sustained: [['case'], ['temperature']],
  expansion: [['cases', 'cycles'], ['sustained']],
  occasional: [['sustained', 'occasional'], ['temperature']],
  pressure: [['case'], ['temperature']],
};

function checkDesign(design, path, cases) {
  record(design, path, ['code', 'installTemperature', 'checks'],
    ['pressureStiffening', 'pressureElongation', 'sustainedIndices', 'liberalAllowable', 'fm']);
  if (design.code !== 'B31.3') fail(`${path}.code`, 'expected "B31.3"');
  finite(design.installTemperature, `${path}.installTemperature`);
  for (const key of ['pressureStiffening', 'pressureElongation', 'sustainedIndices', 'liberalAllowable']) {
    if (Object.hasOwn(design, key) && typeof design[key] !== 'boolean') fail(`${path}.${key}`, 'expected true or false');
  }
  if (Object.hasOwn(design, 'fm') && ![1, 1.2].includes(design.fm)) fail(`${path}.fm`, 'expected 1.0 or 1.2');
  array(design.checks, `${path}.checks`, 0, 500);
  const ids = new Set();
  for (const [i, check] of design.checks.entries()) {
    const p = `${path}.checks[${i}]`;
    if (!check || typeof check !== 'object' || !Object.hasOwn(CHECK_FIELDS, check.type)) {
      fail(`${p}.type`, `expected one of ${Object.keys(CHECK_FIELDS).join(', ')}`);
    }
    const [required, optional] = CHECK_FIELDS[check.type];
    record(check, p, ['id', 'type', ...required], optional);
    identifier(check.id, `${p}.id`);
    if (ids.has(check.id)) fail(`${p}.id`, `duplicate ID "${check.id}"`);
    ids.add(check.id);
    for (const key of ['case', 'sustained', 'occasional']) if (Object.hasOwn(check, key)) foreignKey(check[key], `${p}.${key}`, cases);
    if (Object.hasOwn(check, 'temperature')) finite(check.temperature, `${p}.temperature`);
    if (check.type === 'expansion') {
      array(check.cases, `${p}.cases`, 2, 2);
      check.cases.forEach((id, j) => foreignKey(id, `${p}.cases[${j}]`, cases));
      if (check.cases[0] === check.cases[1]) fail(`${p}.cases`, 'a range needs two different cases');
      positive(check.cycles, `${p}.cycles`);
    }
  }
}

function checkSupportMotions(motions, path, nodes) {
  array(motions, path, 0, nodes.size);
  const moved = new Set();
  for (const [i, motion] of motions.entries()) {
    const itemPath = `${path}[${i}]`;
    record(motion, itemPath, ['node', 'translation', 'rotation']);
    foreignKey(motion.node, `${itemPath}.node`, nodes);
    const node = nodes.get(motion.node);
    if (moved.has(node.id)) fail(`${itemPath}.node`, `duplicate support motion for node "${node.id}"`);
    moved.add(node.id);
    for (const [field, offset] of [['translation', 0], ['rotation', 3]]) {
      vector(motion[field], `${itemPath}.${field}`);
      for (let j = 0; j < 3; j++) {
        if (motion[field][j] !== 0 && !node.restraints[offset + j]) {
          fail(`${itemPath}.${field}[${j}]`, `motion requires a fixed restraint at node "${node.id}" on this DOF`);
        }
      }
    }
  }
}

function checkHydraulicFields(values, nodes, members) {
  const path = 'hydraulics';
  record(values, path, ['sourceNode', 'sourcePressure', 'density', 'dynamicViscosity', 'roughness', 'demands', 'minorLosses']);
  foreignKey(values.sourceNode, `${path}.sourceNode`, nodes);
  for (const key of ['sourcePressure', 'density', 'dynamicViscosity', 'roughness']) finite(values[key], `${path}.${key}`);
  array(values.demands, `${path}.demands`, 0, nodes.size);
  for (const [i, demand] of values.demands.entries()) {
    const itemPath = `${path}.demands[${i}]`;
    record(demand, itemPath, ['node', 'flow']);
    foreignKey(demand.node, `${itemPath}.node`, nodes);
    finite(demand.flow, `${itemPath}.flow`);
  }
  array(values.minorLosses, `${path}.minorLosses`, 0, 5000);
  for (const [i, loss] of values.minorLosses.entries()) {
    const itemPath = `${path}.minorLosses[${i}]`;
    record(loss, itemPath, ['member', 'k']);
    foreignKey(loss.member, `${itemPath}.member`, members);
    finite(loss.k, `${itemPath}.k`);
  }
}

export function validateModel(model) {
  record(model, 'model', ['schemaVersion', 'name', 'nodes', 'sections', 'members', 'cases'], ['hydraulics', 'design', 'materials']);
  if (model.schemaVersion !== 1) fail('schemaVersion', 'expected version 1');
  label(model.name, 'name', 160);
  const nodes = entityList(model.nodes, 'nodes', MAX_NODES, ['x', 'y', 'z', 'restraints'], checkNode, ['springs', 'bend', 'fitting', 'supports']);
  const materials = Object.hasOwn(model, 'materials')
    ? entityList(model.materials, 'materials', 100, [], checkMaterial, ['base', 'name', 'density', 'poissonRatio', 'minTemperature', 'modulus', 'thermalStrain', 'allowable'])
    : new Map();
  const sections = entityList(model.sections, 'sections', 500, sectionFields, (section, path) => {
    checkSection(section, path);
    if (Object.hasOwn(section, 'material') && !materials.has(section.material) && !Object.hasOwn(MATERIALS, section.material)) {
      identifier(section.material, `${path}.material`);
      fail(`${path}.material`, `unknown material "${section.material}"`);
    }
  }, ['material', 'corrosionAllowance', 'millTolerance', 'jointFactor', 'weldStrengthFactor']);

  const connectedNodes = new Set();
  const pairs = new Set();
  const members = entityList(model.members, 'members', 5000, ['from', 'to', 'section'], (member, path) => {
    foreignKey(member.from, `${path}.from`, nodes);
    foreignKey(member.to, `${path}.to`, nodes);
    foreignKey(member.section, `${path}.section`, sections);
    if (Object.hasOwn(member, 'flexibleAssembly')) checkFlexibleAssembly(member.flexibleAssembly, `${path}.flexibleAssembly`);
    const a = nodes.get(member.from);
    const b = nodes.get(member.to);
    const length = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    if (!(length > 0 && Number.isFinite(length))) fail(path, `member "${member.id}" must have finite, positive length`);
    const pair = JSON.stringify([a.id, b.id].sort());
    if (pairs.has(pair)) fail(path, `duplicate member between "${a.id}" and "${b.id}"`);
    pairs.add(pair);
    connectedNodes.add(a.id);
    connectedNodes.add(b.id);
  }, ['flexibleAssembly']);
  for (const id of nodes.keys()) {
    if (!connectedNodes.has(id)) fail('nodes', `node "${id}" has no attached member`);
  }

  const install = model.design?.installTemperature;
  const cases = entityList(model.cases, 'cases', 256, ['name', 'gravity', 'fluidDensity', 'deltaTemperature', 'pressure', 'nodalLoads'], (loadCase, path) => {
    label(loadCase.name, `${path}.name`, 160);
    vector(loadCase.gravity, `${path}.gravity`);
    nonnegative(loadCase.fluidDensity, `${path}.fluidDensity`);
    finite(loadCase.deltaTemperature, `${path}.deltaTemperature`);
    nonnegative(loadCase.pressure, `${path}.pressure`);
    array(loadCase.nodalLoads, `${path}.nodalLoads`, 0, nodes.size);
    const loaded = new Set();
    for (const [i, load] of loadCase.nodalLoads.entries()) {
      const itemPath = `${path}.nodalLoads[${i}]`;
      record(load, itemPath, ['node', 'force', 'moment']);
      foreignKey(load.node, `${itemPath}.node`, nodes);
      if (loaded.has(load.node)) fail(`${itemPath}.node`, `combine loads at node "${load.node}" into one entry`);
      loaded.add(load.node);
      vector(load.force, `${itemPath}.force`);
      vector(load.moment, `${itemPath}.moment`);
    }
    if (Object.hasOwn(loadCase, 'supportMotions')) checkSupportMotions(loadCase.supportMotions, `${path}.supportMotions`, nodes);
    if (Object.hasOwn(loadCase, 'temperature')) {
      finite(loadCase.temperature, `${path}.temperature`);
      if (!Number.isFinite(install)) fail(`${path}.temperature`, 'a metal temperature needs design.installTemperature');
      const expected = loadCase.temperature - install;
      if (Math.abs(loadCase.deltaTemperature - expected) > 1e-9 * Math.max(1, Math.abs(expected))) {
        fail(`${path}.deltaTemperature`, `must equal temperature − installTemperature (${expected} K)`);
      }
    }
  }, ['supportMotions', 'temperature']);
  if (Object.hasOwn(model, 'design')) checkDesign(model.design, 'design', cases);
  if (Object.hasOwn(model, 'hydraulics')) checkHydraulicFields(model.hydraulics, nodes, members);
  return model;
}
