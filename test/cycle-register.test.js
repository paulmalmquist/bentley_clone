import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { auditCycles } from '../core/cycle-register.js';

function modelWithRanges() {
  const model = JSON.parse(readFileSync(new URL('../examples/cantilever.json', import.meta.url), 'utf8'));
  const base = model.cases[0];
  model.cases = ['AM', 'MID', 'PM'].map(id => ({...base, id, name: id}));
  model.design = {code: 'B31.3', installTemperature: 20, checks: [
    {id: 'FIRST', type: 'expansion', cases: ['AM','MID'], cycles: 3},
    {id: 'STATIC', type: 'sustained', case: 'MID'},
    {id: 'SECOND', type: 'expansion', cases: ['MID','PM'], cycles: 4},
    {id: 'FULL', type: 'expansion', cases: ['AM','PM'], cycles: 2},
  ]};
  return model;
}

function entry(id, check, cycles) {
  const cases = check === 'FIRST' ? ['AM','MID'] : ['MID','PM'];
  return {id, check, cases, cycles, source: 'Log sheet revision B, row ' + id};
}
const ledger = (model, entries) => ({schemaVersion: 1, modelName: model.name, entries});

test('cycle register preserves observations per range and distinguishes missing coverage', () => {
  const model = modelWithRanges();
  const entries = [entry('1','SECOND',2), entry('2','FIRST',0.5), entry('3','FIRST',4)];
  const snapshot = structuredClone(model);
  const result = auditCycles(model, ledger(model,entries));
  // FIRST: 0.5 + 4 = 4.5, or 1.5 above 3. SECOND: 2 is two below 4. FULL has no records.
  assert.equal(result.entryCount, 3);
  assert.equal(result.modelName, model.name);
  assert.deepEqual(result.ranges.map(r => [r.check, r.cases, r.configuredCycles, r.recordedCycles, r.difference, r.hasRecords]), [
    ['FIRST',['AM','MID'],3,4.5,1.5,true], ['SECOND',['MID','PM'],4,2,-2,true], ['FULL',['AM','PM'],2,0,-2,false],
  ]);
  assert.deepEqual(result.ranges[0].entries, [
    {id: '2', cycles: 0.5, source: 'Log sheet revision B, row 2'},
    {id: '3', cycles: 4, source: 'Log sheet revision B, row 3'},
  ]);
  assert.deepEqual(auditCycles(model, ledger(model,entries)), result);
  assert.deepEqual(model, snapshot);
});

test('an empty ledger displays every configured expansion range without any observation claims', () => {
  const model = modelWithRanges();
  const result = auditCycles(model, ledger(model,[]));
  assert.equal(result.entryCount,0);
  assert.equal(result.ranges.length,3);
  assert.ok(result.ranges.every(r => !r.hasRecords && r.recordedCycles === 0 && !r.entries.length));
});

test('duplicate event IDs, including those repeated under a different range, fail visibly', () => {
  const model = modelWithRanges();
  for (const range of ['FIRST','SECOND']) {
    const rows = [entry('4','FIRST',2), entry('4',range,0.5)];
    assert.throws(() => auditCycles(model,ledger(model,rows)), /repeats entry ID/);
  }
});

test('invalid counts and half-cycle totals outside exact numerical representation are rejected', () => {
  const model = modelWithRanges();
  for (const n of [0, -1, 0.25, NaN, Infinity, '1', 2 ** 52]) {
    assert.throws(() => auditCycles(model,ledger(model,[entry('1','FIRST',n)])), /cycles/);
  }
  const limit = Number.MAX_SAFE_INTEGER / 2;
  const nearLimit = ledger(model,[entry('1','FIRST',limit - 0.5), entry('2','FIRST',0.5)]);
  assert.equal(auditCycles(model,nearLimit).ranges[0].recordedCycles, limit);
  nearLimit.entries.push(entry('3','FIRST',0.5));
  assert.throws(() => auditCycles(model,nearLimit), /exact half-cycle range/);
});

test('version, model name, entry fields, provenance and expansion references are checked', () => {
  const model = modelWithRanges();
  const valid = ledger(model,[entry('1','FIRST',0.5)]);
  for (const [field,value] of [['schemaVersion',2],['modelName','Other'],['entries',{}],['surplus',null]]) {
    assert.throws(() => auditCycles(model,{...valid,[field]:value}));
  }
  for (const [field,value] of [['id',' 1'],['id',2],['source',' '],['source','A\nB'],['foo','bar'],['check','STATIC'],['check','UNKNOWN']]) {
    assert.throws(() => auditCycles(model,ledger(model,[{...valid.entries[0],[field]:value}])));
  }
  const absentSource = {...valid.entries[0]};
  delete absentSource.source;
  assert.throws(() => auditCycles(model,ledger(model,[absentSource])), /source/);
  delete model.design;
  assert.throws(() => auditCycles(model,ledger(model,[])), /expansion check/);
});

test('model validation catches two coincident case references before bookkeeping', () => {
  const model = modelWithRanges();
  model.design.checks[0].cases = ['AM','AM'];
  assert.throws(() => auditCycles(model,ledger(model,[])), /two different cases/);
});

test('observations can traverse the range in either direction and detect reused check IDs', () => {
  const model = modelWithRanges();
  const row = {...entry('1','FIRST',0.5), cases: ['MID','AM']};
  assert.equal(auditCycles(model,ledger(model,[row])).ranges[0].recordedCycles,0.5);
  for (const cases of [undefined, ['AM','AM'], ['AM'], ['AM','MID','AM']]) {
    assert.throws(() => auditCycles(model,ledger(model,[{...row,cases}])), /must match the two cases/);
  }
  model.design.checks[0].cases = ['AM','PM'];
  assert.throws(() => auditCycles(model,ledger(model,[row])), /must match the two cases/);
});
