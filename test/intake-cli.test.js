import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const model = 'examples/flex-intake.json';
const bench = 'examples/flex-intake-bench.json';
const ledger = 'verification/flex-intake-cycles.json';
const digest = path => createHash('sha256').update(readFileSync(new URL('../'+path,import.meta.url))).digest('hex');
const run = (...args) => spawnSync(process.execPath,['bin/pipework.js',...args],{cwd:root,encoding:'utf8'});

test('supplier intake works for a draft; structural and code commands cannot report a numerical pass',()=>{
  const inventory = run('assemblies',model);
  assert.equal(inventory.status,0,inventory.stderr);
  const {assemblies,inputSha256} = JSON.parse(inventory.stdout);
  assert.equal(inputSha256,digest(model));
  assert.deepEqual(assemblies.map(row=>[row.kind,row.missing.length]),[['bellows',0],['hose',4]]);
  for (const args of [['frame',model,'Rest'],['codecheck',model],['batch',model]]) {
    const res = run(...args);
    assert.equal(res.status,1);
    assert.match(res.stderr,/flexible assembly/i);
    assert.equal(res.stdout,'');
  }
  const report = run('report',model,'Rest');
  assert.equal(report.status,0,report.stderr);
  assert.match(report.stdout,/Flexible assembly supplier record/);
  assert.match(report.stdout,/unsupported-flexible-assembly/);
});

test('bench command identifies a measured mismatch and fingerprints both inputs',()=>{
  const response=run('bench',model,bench);
  assert.equal(response.status,2,response.stderr);
  const result=JSON.parse(response.stdout);
  assert.equal(result.inputSha256,digest(model));
  assert.equal(result.sidecarSha256,digest(bench));
  assert.deepEqual(result.checks.map(c=>[c.axis,c.measuredRate,c.pass]),
    [['axial',20000,true],['lateral',3600,false],['angular',120,true]]);
});

test('cycle register distinguishes a recorded half-cycle from a range with no source records',()=>{
  const response=run('cycles',model,ledger);
  assert.equal(response.status,0,response.stderr);
  const result=JSON.parse(response.stdout);
  assert.equal(result.inputSha256,digest(model));
  assert.equal(result.sidecarSha256,digest(ledger));
  assert.deepEqual(result.ranges.map(r=>[r.recordedCycles,r.hasRecords]),[[12.5,true],[0,false]]);
});
