import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { compareReference } from '../core/compare.js';

test('compare CLI checks dry fixture movements, reactions, extensions and axial forces against the hand reference', () => {
  const run = spawnSync(process.execPath, ['bin/pipework.js', 'compare', 'examples/dry-fit-up.json',
    'verification/dry-fit-up-reference.json'], { cwd: new URL('../', import.meta.url), encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const comparison = JSON.parse(run.stdout);
  assert.equal(comparison.passed, true);
  assert.equal(comparison.checks.length, 10);
});

test('comparison identifies a quantity from the wrong structural analysis', () => {
  function compare(quantity, result) {
    const check = { case: 'test', id: 'B', expected: 0, absoluteTolerance: 0, relativeTolerance: 0, quantity };
    return compareReference({ source: 'Test', checks: [check] }, new Map([['test', result]]), null);
  }
  const node = { id: 'B', displacement: 0 };
  assert.throws(() => compare('ux_m', { kind: 'dry-axial-fit-up', nodes: [node] }), /row 1 quantity ux_m is unavailable for B/i);
  const beam = { nodes: [{ id: 'B', translation: [0, 0, 0] }] };
  assert.throws(() => compare('fitDisplacement_m', beam), /row 1 quantity fitDisplacement_m is unavailable for B/i);
});
