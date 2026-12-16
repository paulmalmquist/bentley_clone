import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { solveFrame } from '../core/frame.js';

const fixture = JSON.parse(readFileSync(new URL('../examples/dry-fit-up.json', import.meta.url)));
const fresh = () => structuredClone(fixture);
const pick = (rows, id) => rows.find(row => row.id === id);

function near(actual, expected, tolerance) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
    `expected ${actual} to agree with ${expected} within ${tolerance}`);
}
const force = (actual, expected) => near(actual, expected, 1e-8); // N
const travel = (actual, expected) => near(actual, expected, 1e-12); // m

test('dry series fixture recovers both member elongations and the signed anchor action', () => {
  for (const [caseId, sign] of [['PULL', 1], ['PUSH', -1]]) {
    const r = solveFrame(fresh(), caseId);
    assert.equal(r.kind, 'dry-axial-fit-up');
    assert.equal(r.caseId, caseId);
    assert.equal(r.axis, 'X');
    // A free cut in either connector carries the entire end load. Elongations add.
    for (const [id, extension] of [['J1', 0.0015], ['H1', 0.003]]) {
      force(pick(r.members, id).axialForce, sign*30);
      travel(pick(r.members, id).extension, sign*extension);
    }
    travel(pick(r.nodes, 'A').displacement, 0);
    travel(pick(r.nodes, 'B').displacement, sign*0.0015);
    travel(pick(r.nodes, 'C').displacement, sign*0.0045);
    force(pick(r.nodes, 'A').reaction, -sign*30);
    for (const id of ['B', 'C']) force(pick(r.nodes, id).reaction, 0);
    force(r.forceResidual, 0);
  }
});

test('imposed travel uses total series compliance and is invariant to a common support translation', () => {
  const m = fresh(), c = m.cases[0];
  pick(m.nodes, 'C').restraints[0] = true;
  c.nodalLoads = [];
  c.supportMotions = [
    {node: 'A', translation:[0.001,0,0], rotation:[0,0,0]},
    {node: 'C', translation:[0.004,0,0], rotation:[0,0,0]},
  ];
  const r = solveFrame(m, c.id);
  // 0.003 m / (1/20,000 + 1/10,000 m/N) = 20 N.
  force(pick(r.nodes, 'A').reaction, -20);
  force(pick(r.nodes, 'C').reaction, +20);
  travel(pick(r.nodes, 'B').displacement, 0.002);
  for (const row of r.members) force(row.axialForce, 20);
  force(r.forceResidual, 0);
});

test('interior force shares between fixed ends according to stiffness', () => {
  const m = fresh();
  pick(m.nodes, 'C').restraints[0] = true;
  m.cases[0].nodalLoads = [{node:'B', force:[30,0,0], moment:[0,0,0]}];
  const r = solveFrame(m, 'PULL');
  // 30/(20,000+10,000) = 0.001 m. Left spring lengthens, right spring shortens.
  travel(pick(r.nodes,'B').displacement, 0.001);
  force(pick(r.nodes,'A').reaction, -20);
  force(pick(r.nodes,'C').reaction, -10);
  force(pick(r.members,'J1').axialForce, 20);
  force(pick(r.members,'H1').axialForce, -10);
  force(r.forceResidual, 0);
});

test('negative global axis, reversed member definitions and reordered inputs preserve tensile force', () => {
  for (const [axisIndex, axisName] of [[1,'Y'],[2,'Z']]) {
    const m = fresh();
    for (const node of m.nodes) {
      const oldX = node.x;
      node.x = 2.5;
      node[axisName.toLowerCase()] = 1 - oldX;
      [node.restraints[axisIndex], node.restraints[0]] = [node.restraints[0], node.restraints[axisIndex]];
    }
    m.nodes.reverse();
    m.members.reverse();
    for (const member of m.members) [member.from,member.to] = [member.to,member.from];
    const load = m.cases[0].nodalLoads[0];
    load.force = [0,0,0];
    load.force[axisIndex] = -30;
    const r = solveFrame(m,'PULL');
    assert.equal(r.axis,axisName);
    force(pick(r.nodes,'A').reaction,30);
    travel(pick(r.nodes,'C').displacement,-0.0045);
    force(pick(r.members,'H1').axialForce,30);
    travel(pick(r.members,'H1').extension,0.003);
    force(r.forceResidual,0);
  }
});

test('loads applied at a fixed datum contribute to the reaction without adding elongation', () => {
  const m = fresh();
  m.cases[0].nodalLoads.push({node:'A',force:[-8,0,0],moment:[0,0,0]});
  const r = solveFrame(m,'PULL');
  force(pick(r.nodes,'A').reaction,-22);
  travel(pick(r.nodes,'C').displacement,0.0045);
  force(r.forceResidual,0);
});

test('an interior datum takes the difference between opposite loads at two free ends', () => {
  const m = fresh();
  pick(m.nodes, 'A').restraints[0] = false;
  pick(m.nodes, 'B').restraints[0] = true;
  m.cases[0].nodalLoads = [
    {node: 'A', force: [-50, 0, 0], moment: [0, 0, 0]},
    {node: 'C', force: [30, 0, 0], moment: [0, 0, 0]},
  ];
  const result = solveFrame(m, 'PULL');
  travel(pick(result.nodes, 'A').displacement, -0.0025);
  travel(pick(result.nodes, 'C').displacement, 0.003);
  force(pick(result.nodes, 'B').reaction, 20);
  force(pick(result.members, 'J1').axialForce, 50);
  force(pick(result.members, 'H1').axialForce, 30);
  force(result.forceResidual, 0);
});

test('each signed travel interval includes its endpoints', () => {
  const m = fresh();
  m.members[0].flexibleAssembly.axialTravelRange = [-0.0015, 0.0015];
  m.members[1].flexibleAssembly.axialTravelRange = [-0.003, 0.003];
  for (const [caseId, sign] of [['PULL', 1], ['PUSH', -1]]) {
    const result = solveFrame(m, caseId);
    travel(pick(result.members, 'J1').extension, sign * 0.0015);
    travel(pick(result.members, 'H1').extension, sign * 0.003);
  }
});

test('a tension-only travel interval allows unloaded and tensile states and rejects compression', () => {
  const m = fresh();
  m.members[1].flexibleAssembly.axialTravelRange = [0, 0.003];
  const pull = solveFrame(m, 'PULL');
  travel(pick(pull.members, 'H1').extension, 0.003);
  assert.throws(() => solveFrame(m, 'PUSH'), /travel/i);
  m.cases[0].nodalLoads = [];
  const unloaded = solveFrame(m, 'PULL');
  travel(pick(unloaded.members, 'H1').extension, 0);
});

test('unsupported fixture conditions produce errors in the structural entry point', async t => {
  const changes = {
    'nonzero wall pressure': m => { m.cases[0].pressure = 1; },
    'filled connector': m => { m.cases[0].fluidDensity = 1; },
    'weight': m => { m.cases[0].gravity = [0,0,-9.81]; },
    'thermal change': m => { m.cases[0].deltaTemperature = 1; },
    'off-axis force': m => { m.cases[0].nodalLoads[0].force[1] = 1; },
    'applied couple': m => { m.cases[0].nodalLoads[0].moment[0] = 1; },
    'tied unit': m => { m.members[0].flexibleAssembly.restraint = 'tied'; },
    'undocumented rate': m => { delete m.members[0].flexibleAssembly.axialStiffness; },
    'missing travel interval': m => { delete m.members[1].flexibleAssembly.axialTravelRange; },
    'above maximum tension travel': m => { m.members[1].flexibleAssembly.axialTravelRange = [-0.006, 0.0029]; },
    'below maximum compression travel': m => {
      m.cases[0].nodalLoads[0].force[0] = -30;
      m.members[0].flexibleAssembly.axialTravelRange = [-0.0014, 0.004];
    },
    'missing revision': m => { delete m.members[1].flexibleAssembly.revision; },
    'installation length mismatch': m => { m.members[1].flexibleAssembly.installationLength = 0.4; },
    'bent layout': m => { m.nodes[2].y = 0.1; },
    'missing transverse guide': m => { m.nodes[2].restraints[1] = false; },
    'free axial rigid body mode': m => { m.nodes[0].restraints[0] = false; },
  };
  for (const [label,change] of Object.entries(changes)) {
    await t.test(label, () => {
      const m = fresh();
      change(m);
      assert.throws(() => solveFrame(m,'PULL'));
    });
  }
});
