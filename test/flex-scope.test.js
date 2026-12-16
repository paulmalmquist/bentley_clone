import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runCodeCheck } from '../core/b313.js';
import { makeEpanetInput } from '../core/epanet.js';
import { solveFrame } from '../core/frame.js';
import { solveHydraulics } from '../core/hydraulics.js';
import { makeReport } from '../core/report.js';

const utility = JSON.parse(readFileSync(new URL('../examples/cooling-water.json',import.meta.url)));
function waterModel() {
  const model = structuredClone(utility);
  for (const section of model.sections) section.material = 'A312-TP304L';
  model.design = { code:'B31.3', installTemperature:20, checks:[{id:'WALL',type:'pressure',case:'DRY'}] };
  return model;
}
function annotatedModel() {
  const model = waterModel();
  model.nodes.find(n => n.id === 'N03').bend = {radius:0.2};
  model.members[1].flexibleAssembly = {kind:'bellows'};
  model.members[4].flexibleAssembly = {kind:'hose',manufacturer:'Pipe & Co.',partNumber:'X',revision:'2',
    datasheet:'<drawing-X>',installationLength:0.9};
  return model;
}

for (const [name,analyze] of [
  ['structural solve', model => solveFrame(model,'DRY')],
  ['hydraulic solve', solveHydraulics],
  ['EPANET export', makeEpanetInput],
  ['pressure-only code check', runCodeCheck],
]) {
  test(name+' identifies every installed flexible assembly before assuming a tube', () => {
    const model = annotatedModel();
    const original = structuredClone(model);
    assert.throws(()=>analyze(model), error =>
      error.message.includes('Flexible assembly') && error.message.includes('P02 (bellows)') &&
      error.message.includes('P05 (hose)'));
    assert.deepEqual(model,original);
  });
}

test('supplier report accepts absent calculations, escapes entered fields and distinguishes completeness', () => {
  const html = makeReport(annotatedModel(),'DRY',null,null);
  assert.match(html,/<h2>Flexible assembly supplier record<\/h2>/);
  assert.match(html,/Missing or unconfirmed: [^.]*Manufacturer/);
  assert.match(html,/All required supplier fields are recorded/);
  assert.match(html,/<td>Installation length \(m\)<\/td><td>0\.9<\/td>/);
  assert.match(html,/Pipe &amp; Co\./);
  assert.match(html,/&lt;drawing-X&gt;/);
  assert.doesNotMatch(html,/<drawing-X>/);
  assert.doesNotMatch(html,/Nodal movement|All checks pass|Nominal straight-pipe stresses/);
});

test('supplier report discards previously solved pipe results in both HTML and its embedded snapshot', () => {
  const model = waterModel();
  const frame = solveFrame(model,'DRY');
  const water = solveHydraulics(model);
  const code = runCodeCheck(model);
  assert.equal(code.passed,true);
  model.members[0].flexibleAssembly = {kind:'hose'};
  const html = makeReport(model,'DRY',frame,water,{},code);
  assert.doesNotMatch(html,/Global equilibrium|Pipe flows and losses|All checks pass|Full-precision results/i);
  for (const key of ['structural','hydraulic','codeCheck']) {
    assert.ok(html.includes('&quot;'+key+'&quot;: null'));
  }
});

test('fit-up reports follow the selected case and discard solved results after the model changes', () => {
  const fixture = JSON.parse(readFileSync(new URL('../examples/dry-fit-up.json', import.meta.url)));
  const previous = solveFrame(fixture, 'PULL');
  const compression = makeReport(fixture, 'PUSH', previous, null);
  assert.match(compression, /<h2>Dry axial fit-up · Push the guided end<\/h2>/);
  assert.match(compression, /<td>C<\/td><td>-4\.5<\/td><td>0<\/td>/);
  assert.match(compression, /<td>H1<\/td><td>hose<\/td><td>-3<\/td><td>-30<\/td>/);
  fixture.members[1].flexibleAssembly.axialTravelRange = [0, 0.003];
  const unavailable = makeReport(fixture, 'PUSH', previous, null);
  assert.match(unavailable, /member H1 extension is outside its supplier axialTravelRange/);
  assert.match(unavailable, /&quot;structural&quot;: null/);
  assert.doesNotMatch(unavailable, /Nodal movement and reactions|Assembly extension and force/);
});
