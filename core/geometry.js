// Turn the user's centreline model into the analysis model: each bend corner becomes an arc of
// short straight segments between two tangent points, and every member end is tagged with the
// fitting that sets its stress intensification. The user model is never mutated.
import { FITTING_TYPES } from './fittings.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => Math.hypot(...a);
const unit = a => scale(a, 1 / norm(a));
const position = n => [n.x, n.y, n.z];

export const TEE_TYPES = ['weldingTee', 'reinforcedTee', 'unreinforcedTee', 'weldolet'];
export const BEND_ID_SEPARATOR = '~';

function incidence(model) {
  const byNode = new Map(model.nodes.map(n => [n.id, []]));
  for (const m of model.members) {
    byNode.get(m.from).push(m);
    byNode.get(m.to).push(m);
  }
  return byNode;
}

// Unit vector from node `id` along member m, away from the node.
function away(nodes, m, id) {
  const here = nodes.get(id), there = nodes.get(m.from === id ? m.to : m.from);
  return unit(sub(position(there), position(here)));
}

export function expandModel(model) {
  const nodes = new Map(model.nodes.map(n => [n.id, n]));
  const sections = new Map(model.sections.map(s => [s.id, s]));
  const byNode = incidence(model);
  const used = new Set(model.nodes.map(n => n.id));
  const fresh = id => {
    if (used.has(id)) throw new Error(`Generated bend node ID "${id}" collides with a model node. Rename that node.`);
    used.add(id);
    return id;
  };

  // 1. Bend geometry.
  const bends = new Map();
  for (const node of model.nodes) {
    if (!node.bend) continue;
    const id = node.id;
    const legs = byNode.get(id);
    if (legs.length !== 2) throw new Error(`Bend at ${id} needs exactly two attached members (found ${legs.length}).`);
    if (node.restraints.some(Boolean) || node.springs?.some(k => k > 0) || node.supports?.length) {
      throw new Error(`Bend corner ${id} is a virtual point. Put supports on a neighbouring node.`);
    }
    if (legs[0].section !== legs[1].section) {
      throw new Error(`Bend at ${id} joins sections ${legs[0].section} and ${legs[1].section}. Place the reducer away from the bend.`);
    }
    const [a, b] = legs.map(m => away(nodes, m, id));
    const angle = Math.PI - Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
    if (angle < Math.PI / 180) throw new Error(`Bend at ${id} is straight (turn below 1°). Remove the bend.`);
    if (angle > Math.PI * 179 / 180) throw new Error(`Bend at ${id} folds back on itself.`);
    const R = node.bend.radius;
    const tangent = R * Math.tan(angle / 2);
    const segments = node.bend.segments ?? Math.max(2, Math.ceil(angle / (Math.PI / 12)));
    const section = sections.get(legs[0].section);
    bends.set(id, { node: id, legs, directions: [a, b], angle, radius: R, tangent, segments, section,
      normal: unit(cross(a, b)), flangedEnds: node.bend.flangedEnds ?? 0,
      thickness: node.bend.thickness ?? section.wallThickness });
  }

  // 2. Trim members at bend corners and check that each straight remainder is real.
  const tangentIds = new Map();
  const outNodes = model.nodes.filter(n => !bends.has(n.id)).map(n => ({ ...n }));
  const extraNodes = [];
  for (const bend of bends.values()) {
    const c = position(nodes.get(bend.node));
    const [a, b] = bend.directions;
    const near = add(c, scale(a, bend.tangent)), far = add(c, scale(b, bend.tangent));
    const ids = [fresh(bend.node + BEND_ID_SEPARATOR + 'N'), fresh(bend.node + BEND_ID_SEPARATOR + 'F')];
    tangentIds.set(bend.legs[0].id + '@' + bend.node, ids[0]);
    tangentIds.set(bend.legs[1].id + '@' + bend.node, ids[1]);
    // Arc: centre on the bisector at R / cos(θ/2) from the corner.
    const bisector = unit(add(a, b));
    const centre = add(c, scale(bisector, bend.radius / Math.cos(bend.angle / 2)));
    const e1 = unit(sub(near, centre));
    const toFar = unit(sub(far, centre));
    const e2 = unit(sub(toFar, scale(e1, dot(toFar, e1))));
    const chain = [ids[0]];
    const points = [near];
    for (let i = 1; i < bend.segments; i++) {
      const phi = bend.angle * i / bend.segments;
      const p = add(centre, add(scale(e1, bend.radius * Math.cos(phi)), scale(e2, bend.radius * Math.sin(phi))));
      chain.push(fresh(bend.node + BEND_ID_SEPARATOR + i));
      points.push(p);
    }
    chain.push(ids[1]);
    points.push(far);
    const free = [false, false, false, false, false, false];
    chain.forEach((id, i) => extraNodes.push({ id, x: points[i][0], y: points[i][1], z: points[i][2], restraints: free.slice(), bendOf: bend.node }));
    bend.chain = chain;
    bend.middle = chain[Math.floor(chain.length / 2)];
    // Chords are shorter than the arc; scale their weight so the bend carries its true mass.
    const chord = 2 * bend.radius * Math.sin(bend.angle / bend.segments / 2);
    bend.weightScale = (bend.radius * bend.angle / bend.segments) / chord;
  }

  const outMembers = [];
  for (const m of model.members) {
    const from = tangentIds.get(m.id + '@' + m.from) ?? m.from;
    const to = tangentIds.get(m.id + '@' + m.to) ?? m.to;
    const pf = from === m.from ? position(nodes.get(m.from)) : position(extraNodes.find(n => n.id === from));
    const pt = to === m.to ? position(nodes.get(m.to)) : position(extraNodes.find(n => n.id === to));
    const original = norm(sub(position(nodes.get(m.to)), position(nodes.get(m.from))));
    const remaining = norm(sub(pt, pf));
    const trimmed = (from !== m.from || to !== m.to);
    if (trimmed && (remaining < 1e-3 * original || dot(sub(pt, pf), sub(position(nodes.get(m.to)), position(nodes.get(m.from)))) <= 0)) {
      throw new Error(`Member ${m.id} is too short for the bend radius at its ends. Reduce the radius or lengthen the member.`);
    }
    outMembers.push({ ...m, from, to });
  }
  for (const bend of bends.values()) {
    for (let i = 0; i < bend.chain.length - 1; i++) {
      outMembers.push({ id: fresh(bend.node + BEND_ID_SEPARATOR + 'b' + (i + 1)), from: bend.chain[i], to: bend.chain[i + 1],
        section: bend.legs[0].section, bend: bend.node, weightScale: bend.weightScale });
    }
  }

  // 3. Point and tee fittings.
  const tees = new Map(), points = new Map();
  for (const node of model.nodes) {
    const f = node.fitting;
    if (!f) continue;
    if (bends.has(node.id)) throw new Error(`Node ${node.id} has both a bend and a fitting.`);
    if (!FITTING_TYPES.includes(f.type)) throw new Error(`Unknown fitting type ${f.type} at ${node.id}.`);
    const legs = byNode.get(node.id);
    if (TEE_TYPES.includes(f.type)) {
      if (legs.length !== 3) throw new Error(`Tee at ${node.id} needs exactly three members (found ${legs.length}).`);
      const dirs = legs.map(m => away(nodes, m, node.id));
      const pairs = [[0, 1, 2], [0, 2, 1], [1, 2, 0]];
      const run = pairs.find(([i, j]) => dot(dirs[i], dirs[j]) < -0.985);
      if (!run) throw new Error(`Tee at ${node.id} has no straight run: two of its members must be collinear.`);
      const [i, j, k] = run;
      const normal = cross(dirs[i], dirs[k]);
      if (norm(normal) < 1e-6) throw new Error(`Tee branch at ${node.id} is parallel to the run.`);
      tees.set(node.id, { node: node.id, fitting: f, run: [legs[i].id, legs[j].id], branch: legs[k].id,
        runSection: sections.get(legs[i].section), branchSection: sections.get(legs[k].section), normal: unit(normal) });
    } else {
      if (f.type === 'reducer') {
        if (legs.length !== 2) throw new Error(`Reducer at ${node.id} needs exactly two members.`);
        const [s1, s2] = legs.map(m => sections.get(m.section));
        if (s1 === s2) throw new Error(`Reducer at ${node.id} joins members of the same section.`);
        const [big, small] = s1.outerDiameter >= s2.outerDiameter ? [s1, s2] : [s2, s1];
        points.set(node.id, { node: node.id, fitting: f, large: big, small });
      } else {
        points.set(node.id, { node: node.id, fitting: f });
      }
    }
  }

  // Nodal loads at a bend corner act at the arc midpoint.
  const remap = id => bends.get(id)?.middle ?? id;
  const cases = model.cases.map(c => ({
    ...c,
    nodalLoads: mergeLoads(c.nodalLoads.map(l => ({ ...l, node: remap(l.node) }))),
  }));

  return {
    nodes: [...outNodes, ...extraNodes], members: outMembers, sections: model.sections, cases,
    bends, tees, points, design: model.design, materials: model.materials, source: model,
  };
}

function mergeLoads(loads) {
  const byNode = new Map();
  for (const l of loads) {
    const prior = byNode.get(l.node);
    if (!prior) byNode.set(l.node, { node: l.node, force: [...l.force], moment: [...l.moment] });
    else for (let i = 0; i < 3; i++) { prior.force[i] += l.force[i]; prior.moment[i] += l.moment[i]; }
  }
  return [...byNode.values()];
}
