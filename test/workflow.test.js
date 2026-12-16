import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { solveFrame } from '../core/frame.js';
import { solveHydraulics } from '../core/hydraulics.js';
import { makeReport } from '../core/report.js';
import { compareReference } from '../core/compare.js';
import { checkEquilibrium } from '../core/equilibrium.js';

const load = path => JSON.parse(readFileSync(new URL('../'+path,import.meta.url)));
const model = load('examples/cooling-water.json');
const cantilever = load('examples/cantilever.json');
const fixture = load('verification/cantilever-reference.json');
const run = (...args) => spawnSync(process.execPath,['bin/pipework.js',...args],{cwd:new URL('..',import.meta.url),encoding:'utf8'});

test('batch CLI emits all named cases, independent water results and a source digest',()=>{
  const response = run('batch','examples/cooling-water.json');
  assert.equal(response.status,0,response.stderr);
  const result = JSON.parse(response.stdout);
  assert.deepEqual(result.structural.map(c=>c.caseId),model.cases.map(c=>c.id));
  assert.match(result.inputSha256,/^[a-f0-9]{64}$/);
  assert.equal(result.hydraulic.sourceFlow,0.0035);
});

test('comparison CLI reads the independent reference at full precision',()=>{
  const response = run('compare','examples/cantilever.json','verification/cantilever-reference.json');
  assert.equal(response.status,0,response.stderr);
  const result=JSON.parse(response.stdout);
  assert.equal(result.passed,true);
  assert.equal(result.checks.length,4);
  assert.ok(result.checks.every(c=>c.error<=c.limit));
});

test('comparison identifies changed signs, bad units, IDs, missing cases and nonfinite tolerances',()=>{
  const cases = new Map([['TIP',solveFrame(cantilever,'TIP')]]);
  const check = fixture.checks[0];
  const ref = v=>({source:'Independent target',checks:[{...check,...v}]});
  assert.equal(compareReference(ref({expected:-check.expected}),cases,null).passed,false);
  for (const patch of [{quantity:'uz_mm'},{id:'unknown'},{case:'wrong'},{relativeTolerance:Infinity},{expected:null}]) {
    assert.throws(()=>compareReference(ref(patch),cases,null));
  }
});

test('report retains exact signed SI result data, model snapshot and solver scope',()=>{
  const sample = structuredClone(model);
  sample.name='Review <header> & fittings';
  const frame = solveFrame(sample,'OPERATING'), water = solveHydraulics(sample);
  const report = makeReport(sample,'OPERATING',frame,water);
  assert.ok(report.includes('Review &lt;header&gt; &amp; fittings'));
  assert.ok(report.includes(String(frame.nodes.at(-1).translation[2])));
  assert.ok(report.includes('Nominal straight-pipe stresses'));
  assert.ok(report.includes('Axial start (MPa)'));
  assert.ok(report.includes('Torsional shear (MPa)'));
  assert.ok(!report.includes('<script'));
  assert.throws(()=>makeReport(sample,'DRY',frame,water));
  assert.ok(makeReport(sample,'DRY',null,water,{structural:'Unstable model'}).includes('Unstable model'));
});

test('physical global balance covers every declared header case and detects a changed support reaction',()=>{
  for (const c of model.cases) {
    const r = solveFrame(model,c.id);
    assert.equal(checkEquilibrium(model,c,r.nodes).withinTolerance,true);
    r.nodes[0].reactionForce[1]+=1;
    const altered = checkEquilibrium(model,c,r.nodes);
    assert.equal(altered.withinTolerance,false);
    assert.ok(Math.abs(altered.forceNorm-1)<1e-7);
  }
});

test('bad CLI case fails without printing any numerical results',()=>{
  const res=run('frame','examples/cantilever.json','missing');
  assert.equal(res.status,1);
  assert.equal(res.stdout,'');
  assert.match(res.stderr,/case/i);
});

test('partial report keeps structural results when the hydraulic model contains a loop',t=>{
  const dir = mkdtempSync(join(tmpdir(),'pipework-test-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file = join(dir,'loop.json');
  const loop = structuredClone(model);
  loop.members.push({id:'P07',from:'N05',to:'N07',section:'BRANCH'});
  writeFileSync(file,JSON.stringify(loop));
  const res = run('report',file,'DRY');
  assert.equal(res.status,0,res.stderr);
  assert.match(res.stderr,/Partial report/);
  assert.match(res.stdout,/Global equilibrium/);
  assert.match(res.stdout,/tree|loop/i);
});

test('CLI returns status 2 on an out-of-tolerance external reference',t=>{
  const dir = mkdtempSync(join(tmpdir(),'pipework-test-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file = join(dir,'reference.json');
  const changed = structuredClone(fixture);
  changed.checks[0].expected *= -1;
  writeFileSync(file,JSON.stringify(changed));
  const res = run('compare','examples/cantilever.json',file);
  assert.equal(res.status,2,res.stderr);
  assert.equal(JSON.parse(res.stdout).checks[0].pass,false);
});
