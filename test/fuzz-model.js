// Seeded random 3D pipe frames for differential and metamorphic testing.
export function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

const FIXED = [true, true, true, true, true, true];
const FREE = [false, false, false, false, false, false];

export function randomFrame(seed, { nodes: count = 4 + Math.floor(rng(seed * 7 + 3)() * 12) } = {}) {
  const r = rng(seed);
  const between = (a, b) => a + (b - a) * r();
  const pick = list => list[Math.floor(r() * list.length)];
  const nodes = [{ id: 'N0', x: 0, y: 0, z: 0, restraints: FIXED.slice() }];
  const members = [];
  // Grow a routed line: each new node is offset along one or more axes from an existing node.
  for (let i = 1; i < count; i++) {
    const parent = r() < 0.75 ? nodes[i - 1] : pick(nodes);
    let x, y, z;
    do {
      const axis = Math.floor(r() * 4);
      const d = between(0.4, 4) * (r() < 0.5 ? -1 : 1);
      [x, y, z] = [parent.x, parent.y, parent.z];
      if (axis === 0) x += d; else if (axis === 1) y += d; else if (axis === 2) z += d;
      else { x += d; y += between(-2, 2); z += between(-1, 1); }
    } while (nodes.some(n => Math.hypot(n.x - x, n.y - y, n.z - z) < 0.2));
    const node = { id: 'N' + i, x, y, z, restraints: FREE.slice() };
    const roll = r();
    if (roll < 0.12) node.restraints = FIXED.slice();
    else if (roll < 0.3) node.restraints = [false, false, true, false, false, false]; // vertical rest, bilateral
    else if (roll < 0.4) node.springs = [0, 0, between(1e4, 1e7), 0, 0, 0];
    else if (roll < 0.45) node.springs = [between(1e3, 1e6), between(1e3, 1e6), 0, between(1e2, 1e5), 0, 0];
    nodes.push(node);
    members.push({ id: 'M' + i, from: r() < 0.5 ? parent.id : node.id, to: '', section: pick(['S1', 'S2']) });
    const m = members.at(-1);
    m.to = m.from === parent.id ? node.id : parent.id;
  }
  // Always end on an anchor so thermal cases are restrained, and sometimes close a loop.
  nodes.at(-1).restraints = FIXED.slice();
  delete nodes.at(-1).springs;
  if (count > 5 && r() < 0.4) {
    const a = nodes[1 + Math.floor(r() * (count - 3))], b = nodes.at(-2);
    const exists = members.some(m => (m.from === a.id && m.to === b.id) || (m.from === b.id && m.to === a.id));
    if (a !== b && !exists && Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) > 0.2) {
      members.push({ id: 'LOOP', from: a.id, to: b.id, section: 'S1' });
    }
  }
  const sections = [
    { id: 'S1', outerDiameter: 0.1143, wallThickness: 0.00602, youngModulus: 2.03e11, poissonRatio: 0.3, density: 7850, thermalExpansion: 1.17e-5 },
    { id: 'S2', outerDiameter: 0.2191, wallThickness: 0.00818, youngModulus: 1.95e11, poissonRatio: 0.29, density: 7900, thermalExpansion: 1.6e-5 },
  ];
  const free = nodes.filter(n => !n.restraints.every(Boolean));
  const loaded = free.slice(0, 3);
  const anchors = nodes.filter(n => n.restraints.every(Boolean));
  const cases = [
    { id: 'SUS', name: 'Sustained', gravity: [0, 0, -9.80665], fluidDensity: 998, deltaTemperature: 0, pressure: 1e6,
      nodalLoads: loaded.map(n => ({ node: n.id, force: [between(-2e3, 2e3), between(-2e3, 2e3), between(-5e3, 0)], moment: [between(-500, 500), between(-500, 500), between(-500, 500)] })) },
    { id: 'EXP', name: 'Expansion', gravity: [0, 0, 0], fluidDensity: 0, deltaTemperature: between(-40, 180), pressure: 0, nodalLoads: [],
      supportMotions: [{ node: anchors.at(-1).id, translation: [between(-0.01, 0.01), between(-0.01, 0.01), between(-0.01, 0.01)], rotation: [0, between(-0.002, 0.002), 0] }] },
  ];
  return { schemaVersion: 1, name: 'Fuzz frame ' + seed, nodes, sections, members, cases };
}
