// Shared input contract. All dimensions, loads and material properties use SI.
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
}

const sectionFields = ['outerDiameter', 'wallThickness', 'youngModulus', 'poissonRatio', 'density', 'thermalExpansion'];

function checkSection(section, path) {
  for (const key of ['outerDiameter', 'wallThickness', 'youngModulus', 'density']) positive(section[key], `${path}.${key}`);
  if (section.wallThickness >= section.outerDiameter / 2) fail(`${path}.wallThickness`, 'must leave a positive inside diameter');
  finite(section.poissonRatio, `${path}.poissonRatio`);
  if (section.poissonRatio <= -1 || section.poissonRatio >= 0.5) fail(`${path}.poissonRatio`, 'must be between −1 and 0.5 (exclusive)');
  finite(section.thermalExpansion, `${path}.thermalExpansion`);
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
  record(model, 'model', ['schemaVersion', 'name', 'nodes', 'sections', 'members', 'cases'], ['hydraulics']);
  if (model.schemaVersion !== 1) fail('schemaVersion', 'expected version 1');
  label(model.name, 'name', 160);
  const nodes = entityList(model.nodes, 'nodes', MAX_NODES, ['x', 'y', 'z', 'restraints'], checkNode, ['springs']);
  const sections = entityList(model.sections, 'sections', 500, sectionFields, checkSection);

  const connectedNodes = new Set();
  const pairs = new Set();
  const members = entityList(model.members, 'members', 5000, ['from', 'to', 'section'], (member, path) => {
    foreignKey(member.from, `${path}.from`, nodes);
    foreignKey(member.to, `${path}.to`, nodes);
    foreignKey(member.section, `${path}.section`, sections);
    const a = nodes.get(member.from);
    const b = nodes.get(member.to);
    const length = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    if (!(length > 0 && Number.isFinite(length))) fail(path, `member "${member.id}" must have finite, positive length`);
    const pair = JSON.stringify([a.id, b.id].sort());
    if (pairs.has(pair)) fail(path, `duplicate member between "${a.id}" and "${b.id}"`);
    pairs.add(pair);
    connectedNodes.add(a.id);
    connectedNodes.add(b.id);
  });
  for (const id of nodes.keys()) {
    if (!connectedNodes.has(id)) fail('nodes', `node "${id}" has no attached member`);
  }

  entityList(model.cases, 'cases', 256, ['name', 'gravity', 'fluidDensity', 'deltaTemperature', 'pressure', 'nodalLoads'], (loadCase, path) => {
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
  }, ['supportMotions']);
  if (Object.hasOwn(model, 'hydraulics')) checkHydraulicFields(model.hydraulics, nodes, members);
  return model;
}
