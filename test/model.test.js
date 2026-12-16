import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateModel } from '../core/model.js';

function example(name = 'cantilever') {
  return JSON.parse(readFileSync(new URL(`../examples/${name}.json`, import.meta.url), 'utf8'));
}

test('all examples round-trip without implicit conversion or mutation', () => {
  for (const file of ['cantilever', 'cooling-water', 'support-movement']) {
    const model = example(file);
    const snapshot = JSON.stringify(model);
    assert.equal(validateModel(model), model);
    assert.equal(JSON.stringify(model), snapshot);
    assert.deepEqual(validateModel(JSON.parse(snapshot)), model);
  }
});

const invalidModels = [
  ['unsupported version', m => { m.schemaVersion = 2; }, /schemaVersion/],
  ['unsupported units', m => { m.lengthUnits = 'ft'; }, /lengthUnits.*unsupported/],
  ['unsupported component type', m => { m.members[0].bendRadius = 1; }, /members\[0\].bendRadius.*unsupported/],
  ['misspelled load', m => { m.cases[0].nodalLoad = []; }, /nodalLoad.*unsupported/],
  ['missing temperature', m => { delete m.cases[0].deltaTemperature; }, /deltaTemperature.*missing/],
  ['surplus node count', m => { m.nodes = Array(101).fill(m.nodes[0]); }, /nodes.*100/],
  ['duplicate node ID', m => { m.nodes[1].id = m.nodes[0].id; }, /duplicate ID/],
  ['invalid text conversion', m => { m.nodes[0].x = '0'; }, /nodes\[0\].x.*finite number/],
  ['non-finite coordinate', m => { m.nodes[0].x = Infinity; }, /nodes\[0\].x.*finite number/],
  ['missing restraint DOF', m => { m.nodes[0].restraints.pop(); }, /restraints.*length 6/],
  ['coerced restraint', m => { m.nodes[0].restraints[0] = 1; }, /restraints\[0\].*true or false/],
  ['unknown end point', m => { m.members[0].from = 'gone'; }, /from.*unknown reference/],
  ['unknown section', m => { m.members[0].section = 'gone'; }, /section.*unknown reference/],
  ['empty member', m => { m.nodes[1].x = m.nodes[0].x; }, /positive length/],
  ['double-counted span', m => { m.members.push({ id: 'reverse', from: 'B', to: 'A', section: 'TUBE' }); }, /duplicate member/],
  ['orphan point', m => { m.nodes.push({ ...m.nodes[1], id: 'unused' }); }, /unused.*no attached member/],
  ['solid section', m => { m.sections[0].wallThickness = 0.05; }, /wallThickness.*positive inside diameter/],
  ['degenerate section material', m => { m.sections[0].poissonRatio = -1; }, /poissonRatio/],
  ['negative content density', m => { m.cases[0].fluidDensity = -4; }, /fluidDensity.*nonnegative/],
  ['bad gravity component', m => { m.cases[0].gravity[1] = null; }, /gravity\[1\].*finite number/],
  ['load references absent point', m => { m.cases[0].nodalLoads[0].node = 'missing'; }, /node.*unknown reference/],
  ['duplicate nodal load', m => { m.cases[0].nodalLoads.push(m.cases[0].nodalLoads[0]); }, /combine loads at node/],
  ['sparse force vector', m => { delete m.cases[0].nodalLoads[0].force[0]; }, /force\[0\].*finite number/],
  ['overlong ID', m => { m.cases[0].id = 'a'.repeat(65); }, /cases\[0\].id.*64/],
];

for (const [description, change, message] of invalidModels) {
  test(`pinpoints ${description}`, () => {
    const model = example();
    change(model);
    assert.throws(() => validateModel(model), message);
  });
}

test('hydraulic input rejects an unknown demand node and misspelled loss coefficient', () => {
  const model = example('cooling-water');
  model.hydraulics.demands[0].node = 'unknown';
  assert.throws(() => validateModel(model), /demands\[0\].node.*unknown reference/);
  model.hydraulics.demands[0].node = 'N05';
  model.hydraulics.minorLosses[0].lossCoefficient = 1.2;
  assert.throws(() => validateModel(model), /minorLosses\[0\].lossCoefficient.*unsupported/);
});

test('IDs are opaque strings even when matching JavaScript object keys', () => {
  const model = example();
  model.nodes[1].id = '__proto__';
  model.members[0].to = '__proto__';
  model.cases[0].nodalLoads[0].node = '__proto__';
  assert.equal(validateModel(model), model);
});

const invalidSupports = [
  ['wrong stiffness count', m => { m.nodes[1].springs.pop(); }, /springs.*length 6/],
  ['negative spring stiffness', m => { m.nodes[1].springs[2] = -10; }, /springs\[2\].*nonnegative/],
  ['nonfinite rotational stiffness', m => { m.nodes[1].springs[5] = Infinity; }, /springs\[5\].*finite number/],
  ['spring on fixed translation', m => { m.nodes[1].restraints[2] = true; }, /springs\[2\].*fixed restraint/],
  ['unknown motion node', m => { m.cases[1].supportMotions[0].node = 'missing'; }, /supportMotions\[0\].node.*unknown reference/],
  ['duplicate support motion', m => { m.cases[1].supportMotions.push(m.cases[1].supportMotions[0]); }, /duplicate support motion/],
  ['motion on free translation', m => { m.nodes[2].restraints[2] = false; }, /translation\[2\].*fixed restraint/],
  ['motion on free rotation', m => { m.nodes[2].restraints[4] = false; m.cases[1].supportMotions[0].rotation[1] = 0.05; }, /rotation\[1\].*fixed restraint/],
  ['nonfinite prescribed angle', m => { m.cases[1].supportMotions[0].rotation[1] = NaN; }, /rotation\[1\].*finite number/],
];
for (const [description, change, message] of invalidSupports) {
  test(`pinpoints ${description}`, () => {
    const model = example('support-movement');
    change(model);
    assert.throws(() => validateModel(model), message);
  });
}

test('a prescribed rotation on a fixed DOF can coexist with springs on other free DOFs', () => {
  const model = example('support-movement');
  model.nodes[1].restraints[4] = true;
  model.cases[1].supportMotions.push({ node: 'B', translation: [0, 0, 0], rotation: [0, 0.001, 0] });
  assert.equal(validateModel(model), model);
});
