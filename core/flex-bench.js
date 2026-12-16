import { validateModel } from './model.js';

const axes = {
  axial:   { field: 'axialStiffness',   displacementUnit: 'm',   loadUnit: 'N',   rateUnit: 'N/m' },
  lateral: { field: 'lateralStiffness', displacementUnit: 'm',   loadUnit: 'N',   rateUnit: 'N/m' },
  angular: { field: 'angularStiffness', displacementUnit: 'rad', loadUnit: 'N·m', rateUnit: 'N·m/rad' },
};

function requireFields(record, fields, path) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    throw new Error(`${path}: expected an object`);
  }
  for (const key of Object.keys(record)) {
    if (!fields.includes(key)) throw new Error(`${path}.${key}: unsupported field`);
  }
  for (const field of fields) {
    if (!Object.hasOwn(record, field)) throw new Error(`${path}.${field}: required field is missing`);
  }
}

function requireLabel(value, field) {
  if (typeof value !== 'string' || !value.trim() || value.length > 1024 || /[\u0000-\u001f\u007f]/u.test(value)) {
    throw new Error(`bench.${field}: expected nonempty text of at most 1,024 characters with no control characters`);
  }
}

function reading(pair, path) {
  if (!Array.isArray(pair) || pair.length !== 2 || !Number.isFinite(pair[0]) || !Number.isFinite(pair[1])) {
    throw new Error(`${path}: expected two finite numbers [displacement, applied load]`);
  }
  return [...pair];
}

function compareWindow(check, index, assembly) {
  const path = `bench.checks[${index}]`;
  requireFields(check, ['axis', 'start', 'end', 'absoluteTolerance', 'relativeTolerance'], path);
  const { axis, absoluteTolerance, relativeTolerance } = check;
  if (typeof axis !== 'string' || !Object.hasOwn(axes, axis)) {
    throw new Error(`${path}.axis: choose axial, lateral or angular`);
  }
  for (const field of ['absoluteTolerance', 'relativeTolerance']) {
    if (!Number.isFinite(check[field]) || check[field] < 0) {
      throw new Error(`${path}.${field}: expected a finite nonnegative number`);
    }
  }
  const { field, displacementUnit, loadUnit, rateUnit } = axes[axis];
  const referenceRate = assembly[field];
  if (!(referenceRate > 0) || !Number.isFinite(referenceRate)) {
    throw new Error(`${path}: the supplier record requires a positive ${field} for this check`);
  }
  const start = reading(check.start, path + '.start'), end = reading(check.end, path + '.end');
  const motion = end[0] - start[0], applied = end[1] - start[1];
  if (motion === 0) throw new Error(`${path}: the measured displacement span must be nonzero`);
  const measuredRate = applied / motion, deltaRate = measuredRate - referenceRate;
  const limit = absoluteTolerance + relativeTolerance * referenceRate;
  if (![motion, applied, measuredRate, deltaRate, limit].every(Number.isFinite)) {
    throw new Error(`${path}: the spring-rate comparison exceeds the finite numeric range`);
  }
  // Force and moment are the applied bench loads. Both readings can be reversed together.
  const pass = measuredRate > 0 && Math.abs(deltaRate) <= limit;
  return { axis, start, end, displacementUnit, loadUnit, rateUnit, absoluteTolerance, relativeTolerance,
    measuredRate, referenceRate, deltaRate, limit, pass };
}

// Compare a supplier's own declared rates against two-point windows from an independent bench record.
export function verifyFlexBench(model, record) {
  validateModel(model);
  const identity = ['member', 'source', 'revision', 'partNumber', 'datasheet', 'datasheetRevision'];
  requireFields(record, [...identity, 'checks'], 'bench');
  for (const field of identity) requireLabel(record[field], field);
  if (!Array.isArray(record.checks) || record.checks.length === 0 || record.checks.length > 1000) {
    throw new Error('bench.checks: expected 1 to 1,000 measurement windows');
  }
  const member = model.members.find(item => item.id === record.member);
  if (!member) throw new Error('bench.member: unknown member ' + record.member);
  const assembly = member.flexibleAssembly;
  if (!assembly) throw new Error('bench.member: the selected member has no flexible assembly record');
  for (const [key, modelKey] of [['partNumber', 'partNumber'], ['datasheet', 'datasheet'], ['datasheetRevision', 'revision']]) {
    if (record[key] !== assembly[modelKey]) {
      throw new Error(`bench.${key}: expected an exact match to the selected assembly's ${modelKey}`);
    }
  }
  const checks = Array.from(record.checks, (check, index) => compareWindow(check, index, assembly));
  return { member: member.id, kind: assembly.kind, source: record.source, revision: record.revision,
    partNumber: assembly.partNumber, datasheet: assembly.datasheet, datasheetRevision: assembly.revision, passed: checks.every(row => row.pass), checks };
}
