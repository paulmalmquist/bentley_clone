import { validateModel } from './model.js';

function fields(value, path, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(path + ' must be an object.');
  }
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) throw new Error(path + '.' + key + ' is unsupported.');
  }
  for (const key of keys) {
    if (!Object.hasOwn(value, key)) throw new Error(path + '.' + key + ' is required.');
  }
}

function text(value, path) {
  if (typeof value !== 'string' || !value.trim() || /[\u0000-\u001f\u007f]/u.test(value)) {
    throw new Error(path + ' requires nonempty single-line text.');
  }
}

export function auditCycles(model, ledger) {
  validateModel(model);
  fields(ledger, 'ledger', ['schemaVersion', 'modelName', 'entries']);
  if (ledger.schemaVersion !== 1) throw new Error('ledger.schemaVersion must be 1.');
  if (ledger.modelName !== model.name) throw new Error('ledger.modelName must match model.name exactly.');
  if (!Array.isArray(ledger.entries)) throw new Error('ledger.entries must be an array.');

  const ranges = new Map();
  for (const check of model.design?.checks ?? []) {
    if (check.type === 'expansion') {
      ranges.set(check.id, {check, halfCycles: 0, entries: []});
    }
  }
  if (!ranges.size) throw new Error('The model must define at least one expansion check to audit cycles.');

  const entryIds = new Set();
  for (const [i, entry] of ledger.entries.entries()) {
    const path = 'ledger.entries[' + i + ']';
    fields(entry, path, ['id', 'check', 'cases', 'cycles', 'source']);
    text(entry.id, path + '.id');
    if (entry.id !== entry.id.trim()) throw new Error(path + '.id contains leading or trailing whitespace.');
    if (entryIds.has(entry.id)) throw new Error(path + '.id repeats entry ID "' + entry.id + '".');
    entryIds.add(entry.id);
    text(entry.check, path + '.check');
    const range = ranges.get(entry.check);
    if (!range) throw new Error(path + '.check must identify a configured expansion check.');
    const [a, b] = range.check.cases;
    const endpoints = entry.cases;
    if (!Array.isArray(endpoints) || endpoints.length !== 2 ||
        !((endpoints[0] === a && endpoints[1] === b) || (endpoints[0] === b && endpoints[1] === a))) {
      throw new Error(path + '.cases must match the two cases named by expansion check "' + entry.check + '".');
    }
    text(entry.source, path + '.source');
    // Count integer half-cycles to detect a lost increment rather than silently rounding it.
    const halfCycles = typeof entry.cycles === 'number' ? 2 * entry.cycles : NaN;
    if (!Number.isSafeInteger(halfCycles) || halfCycles <= 0) {
      throw new Error(path + '.cycles must be a positive whole or half-cycle count expressible in safe integer half-cycles.');
    }
    const sum = range.halfCycles + halfCycles;
    if (!Number.isSafeInteger(sum)) throw new Error(path + '.cycles exceeds the exact half-cycle range for this check.');
    range.halfCycles = sum;
    range.entries.push({id: entry.id, source: entry.source, cycles: entry.cycles});
  }

  return {
    modelName: model.name,
    entryCount: entryIds.size,
    ranges: Array.from(ranges.values(), ({check, halfCycles, entries}) => {
      const recordedCycles = halfCycles / 2;
      return {
        check: check.id, cases: [...check.cases], configuredCycles: check.cycles,
        recordedCycles, difference: recordedCycles - check.cycles, hasRecords: entries.length > 0, entries,
      };
    }),
  };
}
