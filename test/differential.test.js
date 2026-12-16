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
      assert.ok(g.maxBendingMoment >= m.peakMoment * (1 - 1e-9) - 1e-9 * momentScale, `job ${k} ${m.id} peak below sampled maximum`);
      assert.ok(g.maxBendingMoment <= m.peakMoment * (1 + 1e-6) + 1e-6 * momentScale, `job ${k} ${m.id} peak above sampled maximum`);
    });
  });
});
