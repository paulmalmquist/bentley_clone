import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { flexInventory } from '../core/flex-catalog.js';
import { validateModel } from '../core/model.js';

const rawModel = readFileSync(new URL('../examples/cooling-water.json', import.meta.url), 'utf8');

function withAssembly(assembly) {
  const model = JSON.parse(rawModel);
  model.members[0].flexibleAssembly = assembly;
  return model;
}

const source = { manufacturer: 'Sample supplier', partNumber: 'Demo part', datasheet: 'Sample drawing / page 2', revision: 'B' };
const bellows = { kind: 'bellows', ...source, installationLength: 0.32, axialStiffness: 18000,
  lateralStiffness: 10000, angularStiffness: 225, effectiveArea: 0.005, restraint: 'tied' };

test('legacy models have an empty supplier inventory and round-trip unchanged', () => {
  const model = JSON.parse(rawModel);
  const before = structuredClone(model);
  assert.deepEqual(flexInventory(model), []);
  assert.deepEqual(model, before);
});

test('a draft lists missing supplier fields without inserting any substitute values', () => {
  const model = withAssembly({ kind: 'bellows', restraint: 'unknown' });
  const [row] = flexInventory(model);
  assert.deepEqual(row, {
    member: model.members[0].id, kind: 'bellows', restraint: 'unknown', dataComplete: false,
    missing: ['manufacturer', 'partNumber', 'datasheet', 'revision', 'installationLength',
      'axialStiffness', 'lateralStiffness', 'angularStiffness', 'effectiveArea', 'restraint'],
  });
  assert.deepEqual(model.members[0].flexibleAssembly, { kind: 'bellows', restraint: 'unknown' });
});

test('declared records retain member order, SI values and provenance through JSON round trip', () => {
  const model = withAssembly(bellows);
  const hose = { kind: 'hose', ...source, installationLength: 0.55 };
  model.members[2].flexibleAssembly = hose;
  const reopened = JSON.parse(JSON.stringify(model));
  const rows = flexInventory(reopened);
  assert.deepEqual(rows, [
    { member: model.members[0].id, ...bellows, missing: [], dataComplete: true },
    { member: model.members[2].id, ...hose, missing: [], dataComplete: true },
  ]);
  rows[0].partNumber = 'Changed in inventory copy';
  assert.equal(reopened.members[0].flexibleAssembly.partNumber, source.partNumber);
});

test('a supplier reference alone leaves missing technical quantities visible', () => {
  const model = withAssembly({ ...bellows, restraint: 'unknown' });
  delete model.members[0].flexibleAssembly.angularStiffness;
  assert.deepEqual(flexInventory(model)[0].missing, ['angularStiffness', 'restraint']);
});

test('invalid optional supplier data fails at its model location even in incomplete drafts', () => {
  const invalid = [
    [null, 'flexibleAssembly:'], [[], 'flexibleAssembly:'], [{}, '.kind:'],
    [{ kind: 'rubber' }, '.kind:'], [{ kind: 'hose', springRate: 1 }, '.springRate:'],
    [{ kind: 'hose', axialStiffness: 0 }, '.axialStiffness:'],
    [{ kind: 'hose', lateralStiffness: -1 }, '.lateralStiffness:'],
    [{ kind: 'hose', effectiveArea: '0.01' }, '.effectiveArea:'],
    [{ kind: 'hose', angularStiffness: NaN }, '.angularStiffness:'],
    [{ kind: 'hose', installationLength: Infinity }, '.installationLength:'],
    [{ kind: 'bellows', restraint: true }, '.restraint:'],
    [{ kind: 'bellows', revision: '  ' }, '.revision:'],
    [{ kind: 'bellows', datasheet: 'x'.repeat(1025) }, '.datasheet:'],
  ];
  for (const [assembly, part] of invalid) {
    const model = withAssembly(assembly);
    for (const check of [validateModel, flexInventory]) {
      assert.throws(() => check(model), err => err.message.startsWith('members[0].flexibleAssembly') && err.message.includes(part));
    }
  }
});
