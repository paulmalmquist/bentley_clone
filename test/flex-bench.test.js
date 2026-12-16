import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { verifyFlexBench } from '../core/flex-bench.js';

const sourceModel = JSON.parse(readFileSync(new URL('../examples/cantilever.json', import.meta.url)));
function benchModel() {
  const model = structuredClone(sourceModel);
  model.members[0].flexibleAssembly = {
    kind: 'bellows', partNumber: 'P-10', datasheet: 'Supplier bench sheet', revision: '2',
    axialStiffness: 100, lateralStiffness: 30, angularStiffness: 50,
  };
  return model;
}

function window() {
  return { axis: 'axial', start: [0.125, 13], end: [0.375, 37], absoluteTolerance: 1, relativeTolerance: 0.03 };
}

function record(...checks) {
  return { member: sourceModel.members[0].id, source: 'Independent fixture record', revision: 'A',
    partNumber: 'P-10', datasheet: 'Supplier bench sheet', datasheetRevision: '2', checks };
}

test('preloaded measurements use increments and include the tolerance boundary', () => {
  // 24 N over 0.25 m = 96 N/m. The difference of 4 equals the 1 + 3 N/m allowance.
  const measurement = window();
  const result = verifyFlexBench(benchModel(), record(measurement));
  assert.equal(result.passed, true);
  assert.equal(result.partNumber, 'P-10');
  assert.equal(result.revision, 'A');
  assert.equal(result.datasheetRevision, '2');
  const [check] = result.checks;
  assert.deepEqual(
    [check.referenceRate, check.measuredRate, check.deltaRate, check.limit, check.rateUnit],
    [100, 96, -4, 4, 'N/m']
  );
  assert.deepEqual(check.start, measurement.start);
  assert.notEqual(check.start, measurement.start);
});

test('reversing the observation order preserves the measured rate and verdict', () => {
  const forward = window(), reverse = { ...window(), start: forward.end, end: forward.start };
  const result = verifyFlexBench(benchModel(), record(forward, reverse));
  assert.ok(result.checks.every(c => c.measuredRate === 96 && c.pass));
});

test('lateral and angular measurements select distinct supplier rates and SI units', () => {
  // 15 N over 0.5 m = 30 N/m. 18.75 N·m over 0.375 radians = 50 N·m/rad.
  const lateral = { axis: 'lateral', start: [-0.5, 2], end: [0, 17], absoluteTolerance: 0, relativeTolerance: 0 };
  const angular = { axis: 'angular', start: [-0.25, -15], end: [0.125, 3.75], absoluteTolerance: 0, relativeTolerance: 0 };
  const { passed, checks } = verifyFlexBench(benchModel(), record(lateral, angular));
  assert.equal(passed, true);
  assert.deepEqual(checks.map(c => [c.measuredRate, c.referenceRate, c.displacementUnit, c.loadUnit, c.rateUnit]),
    [[30, 30, 'm', 'N', 'N/m'], [50, 50, 'rad', 'N·m', 'N·m/rad']]);
});

test('one failed measurement fails its record, including zero or reversed applied-load signs', () => {
  for (const patch of [
    { absoluteTolerance: 0.99 },
    { end: [0.375, -11], absoluteTolerance: 1000 },
    { end: [0.375, 13], absoluteTolerance: 1000 },
  ]) {
    const { passed, checks } = verifyFlexBench(benchModel(), record(window(), { ...window(), ...patch }));
    assert.equal(passed, false);
    assert.deepEqual(checks.map(c => c.pass), [true, false]);
  }
});

test('malformed windows and overflow identify the affected row', () => {
  for (const patch of [
    { axis: 'twist' }, { bogus: 1 }, { absoluteTolerance: -1 }, { relativeTolerance: NaN },
    { start: [null, 4] }, { end: [0.125, 14] }, { end: [5] },
    { start: [-1e308, 0], end: [1e308, 1] },
    { start: [0, 0], end: [Number.MIN_VALUE, 1e308] }, { relativeTolerance: Number.MAX_VALUE },
  ]) {
    assert.throws(() => verifyFlexBench(benchModel(), record(window(), { ...window(), ...patch })), /bench\.checks\[1\]/);
  }
});

test('records require traceability, bounded data and explicit supplier rates', () => {
  const base = record(window());
  const missingChecks = { ...base };
  delete missingChecks.checks;
  for (const input of [missingChecks, { ...base, revision: '' }, { ...base, checks: [] },
    { ...base, checks: Array(1001).fill(window()) }, { ...base, notes: 'annotation' },
    { ...base, member: 'nonexistent' }]) {
    assert.throws(() => verifyFlexBench(benchModel(), input), /bench[.]/);
  }
  for (const key of ['partNumber', 'datasheet', 'revision', 'axialStiffness']) {
    const model = benchModel();
    delete model.members[0].flexibleAssembly[key];
    assert.throws(() => verifyFlexBench(model, base), /datasheet|partNumber|axialStiffness/);
  }
  assert.throws(() => verifyFlexBench(sourceModel, base), /no flexible assembly/);
});

test('a sidecar cannot silently switch parts, sheets or supplier revisions at the same member', () => {
  const model = benchModel(), measurements = record(window());
  for (const field of ['partNumber', 'datasheet', 'datasheetRevision']) {
    const omitted = { ...measurements };
    delete omitted[field];
    assert.throws(() => verifyFlexBench(model, omitted), /required field is missing/);
    assert.throws(() => verifyFlexBench(model, { ...measurements, [field]: 'different' }), /exact match/);
  }
  model.members[0].flexibleAssembly.revision = '3';
  assert.throws(() => verifyFlexBench(model, measurements), /bench\.datasheetRevision/);
});
