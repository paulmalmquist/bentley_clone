// Differential test against verification/frame_oracle.py, an independent numpy
// implementation with its own element matrices, local axes and dense solver.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { solveFrame } from '../core/frame.js';
import { randomFrame } from './fuzz-model.js';

const oracle = fileURLToPath(new URL('../verification/frame_oracle.py', import.meta.url));
const probe = spawnSync('python3', ['-I', '-c', 'import numpy'], { encoding: 'utf8' });
const skip = probe.status === 0 ? false : 'python3 with numpy is unavailable';

test('300 random 3D frames agree with an independent numpy solver', { skip }, () => {
  const jobs = [], ours = [];
  for (let seed = 1; seed <= 300; seed++) {
    const model = randomFrame(seed);
    for (const c of model.cases) { jobs.push({ model, case: c.id }); ours.push(solveFrame(model, c.id)); }
  }
  const run = spawnSync('python3', ['-I', oracle], { input: JSON.stringify(jobs), encoding: 'utf8', maxBuffer: 1 << 30 });
  assert.equal(run.status, 0, run.stderr);
  const theirs = JSON.parse(run.stdout);
  theirs.forEach((ref, k) => {
    const got = ours[k];
    const scale = field => Math.max(1e-12, ...got.nodes.flatMap(n => n[field].map(Math.abs)));
    for (const field of ['translation', 'rotation', 'reactionForce', 'reactionMoment']) {
      const s = scale(field);
      ref.nodes.forEach((n, i) => n[field].forEach((v, a) => {
        assert.ok(Math.abs(got.nodes[i][field][a] - v) <= 1e-8 * s, `job ${k} ${n.id}.${field}[${a}]: ${got.nodes[i][field][a]} vs ${v}`);
      }));
    }
    // Absolute slack scales with the job's largest moment, like the nodal checks above:
    // a member that carries no moment reports roundoff noise of order 1e-15 x that scale,
    // which a fixed 1e-9 N.m floor misreads as a disagreement on large models.
    const momentScale = Math.max(1e-12, ...ref.members.map(m => m.peakMoment), ...got.members.map(m => m.maxBendingMoment));
    ref.members.forEach((m, i) => {
      const g = got.members[i];
      // The oracle samples 4001 stations; the exact peak can only be equal or slightly higher.
      assert.ok(g.maxBendingMoment >= m.peakMoment * (1 - 1e-9) - 1e-9 * momentScale, `job ${k} ${m.id} peak ${g.maxBendingMoment} below sampled ${m.peakMoment}`);
      assert.ok(g.maxBendingMoment <= m.peakMoment * (1 + 1e-6) + 1e-6 * momentScale, `job ${k} ${m.id} peak ${g.maxBendingMoment} above sampled ${m.peakMoment}`);
    });
  });
});

test('independent oracle recovers free-tip equilibrium in either member direction', { skip }, () => {
  const base = randomFrame(1);
  const section = base.sections[0];
  const span = 2;
  const gravity = 9.80665;
  const area = Math.PI * section.wallThickness * (section.outerDiameter - section.wallThickness);
  const q = gravity * section.density * area;
  const model = {
    schemaVersion: 1, name: 'Terminal equilibrium', sections:[section],
    nodes: [
      {id:'root',x:0,y:0,z:0,restraints:Array(6).fill(true)},
      {id:'tip',x:span,y:0,z:0,restraints:Array(6).fill(false)},
    ],
    members:[{id:'arm',from:'root',to:'tip',section:section.id}],
    cases:[{id:'loaded',name:'Point force, couple and weight',gravity:[0,0,-gravity],deltaTemperature:0,
      fluidDensity:0,pressure:0,nodalLoads:[{node:'tip',force:[0,0,-600],moment:[0,20,0]}]}],
  };
  const unloaded = {...model.cases[0],id:'free',name:'Free expansion',gravity:[0,0,0],deltaTemperature:10,nodalLoads:[]};
  model.cases.push(unloaded);
  const reversed = {...model,members:[{...model.members[0],from:'tip',to:'root'}]};
  const jobs = [model,reversed].flatMap(m=>m.cases.map(c=>({model:m,case:c.id})));
  const run = spawnSync('python3', ['-I',oracle], {input:JSON.stringify(jobs),encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
  const refs = JSON.parse(run.stdout);
  for (const [i,job] of jobs.entries()) {
    // All applied couples and force lever arms about the fixed end act in the same sense.
    const expected = job.case === 'loaded' ? 600*span + 20 + q*span**2/2 : 0;
    assert.ok(Math.abs(refs[i].members[0].peakMoment-expected)<1e-8);
    assert.ok(Math.abs(solveFrame(job.model,job.case).members[0].maxBendingMoment-expected)<1e-8);
  }
});
