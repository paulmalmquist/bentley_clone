// Screen coordinates are separate from model coordinates. All camera views are orthographic.
const SVG = 'http://www.w3.org/2000/svg';
const viewers = new WeakMap();
const defaultYaw = Math.PI / 4;
const defaultPitch = Math.asin(1 / Math.sqrt(3));
let viewportId = 0;

function element(parent, tag, attributes = {}, content) {
  const item = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) item.setAttribute(key, String(value));
  if (content !== undefined) item.textContent = String(content);
  parent.append(item);
  return item;
}

function line(parent, a, b, attributes = {}) {
  return element(parent, 'line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, ...attributes });
}

function project(x, y, z, view, yaw = defaultYaw, pitch = defaultPitch) {
  if (view === 'plan') return { x, y: -y, depth: z };
  if (view === 'front') return { x, y: -z, depth: -y };
  const across = x * Math.cos(yaw) - y * Math.sin(yaw);
  const towards = x * Math.sin(yaw) + y * Math.cos(yaw);
  return { x: across, y: towards * Math.sin(pitch) - z * Math.cos(pitch),
    depth: towards * Math.cos(pitch) + z * Math.sin(pitch) };
}

function between(a, b, t) {
  return a.map((v, i) => Math.round(v + (b[i] - v) * t));
}

const colorStops = [[102, 172, 196], [118, 215, 197], [243, 196, 116]];
const rgb = v => 'rgb(' + v.join(',') + ')';
function valueColor(t) {
  t = Math.max(0, Math.min(1, t));
  return t < 0.5 ? between(colorStops[0], colorStops[1], 2 * t)
    : between(colorStops[1], colorStops[2], 2 * t - 1);
}
function number(v) {
  if (v === 0) return '0';
  if (Math.abs(v) < 0.001 || Math.abs(v) >= 1e5) return v.toExponential(2);
  return Number(v.toPrecision(3)).toString();
}

function addGrid(root, width, height, view, camera) {
  const center = { x: width / 2 + camera.panX, y: height / 2 + camera.panY };
  const radius = Math.hypot(width, height);
  const grid = element(root, 'g', { stroke: '#477681', 'stroke-width': 0.7, 'stroke-opacity': 0.34, 'aria-hidden': true });
  for (const axis of (view === 'front' ? [[1,0,0],[0,0,1]] : [[1,0,0],[0,1,0]])) {
    const v = project(...axis, view, camera.yaw, camera.pitch);
    const len = Math.hypot(v.x, v.y), ux = v.x / len, uy = v.y / len;
    const sceneCenter = (center.x - width / 2) * -uy + (center.y - height / 2) * ux;
    const spacing = 30;
    for (let d = sceneCenter % spacing - radius; d <= radius; d += spacing) {
      const x = width / 2 - d * uy, y = height / 2 + d * ux;
      line(grid, {x:x-radius*ux, y:y-radius*uy}, {x:x+radius*ux, y:y+radius*uy});
    }
  }
}

function addAxes(root, width, height, view, camera) {
  const origin = { x: width - 39, y: height - 30 };
  const labels = [
    ['X', [1, 0, 0], '#e0a58f'], ['Y', [0, 1, 0], '#98cbb1'], ['Z', [0, 0, 1], '#9bbde5']
  ];
  for (const [label, direction, stroke] of labels) {
    const axis = project(...direction, view, camera.yaw, camera.pitch);
    if (Math.hypot(axis.x, axis.y) < 0.1) continue;
    const end = { x: origin.x + 18 * axis.x, y: origin.y + 18 * axis.y };
    line(root, origin, end, { stroke, 'stroke-width': 1.4 });
    element(root, 'text', {
      x: origin.x + 25 * axis.x, y: origin.y + 25 * axis.y + 3, fill: stroke,
      'font-size': 9, 'text-anchor': 'middle'
    }, label);
  }
  element(root, 'circle', { cx: origin.x, cy: origin.y, r: 2.2, fill: '#d0e3e6' });
}

function addLegend(root, defs, id, width, height, magnitude, hydraulic, ready) {
  const x = 17, y = height - 36;
  const label = hydraulic ? 'Flow magnitude · L/s' : 'Max bending stress · MPa';
  const font = { fill: '#d1e0e4', 'font-size': 10 };
  if (!ready) {
    element(root, 'text', { x, y: y + 14, ...font }, 'Model geometry');
    return;
  }
  element(root, 'text', { x, y, ...font }, label);
  const span = width < 420 ? 68 : 99;
  if (magnitude === 0) {
    element(root, 'circle', { cx: x + 3, cy: y + 11, r: 3, fill: rgb(valueColor(0)) });
    element(root, 'text', { x: x + 12, y: y + 14, ...font }, '0 across all members');
    return;
  }
  const gradient = element(defs, 'linearGradient', { id });
  colorStops.forEach((color, i) => element(gradient, 'stop', { offset: i * 0.5, 'stop-color': rgb(color) }));
  element(root, 'text', { x, y: y + 14, ...font }, '0');
  element(root, 'rect', { x: x + 12, y: y + 7, width: span, height: 4, rx: 2, fill: 'url(#' + id + ')' });
  element(root, 'text', { x: x + 18 + span, y: y + 14, ...font }, number(magnitude * (hydraulic ? 1000 : 1e-6)));
}

function interactive(parent, type, id, title, onSelect) {
  const group = element(parent, 'g', {
    role: 'button', tabindex: 0, 'aria-label': title, class: 'pw-pick',
    'data-type': type, 'data-id': id, cursor: 'pointer'
  });
  element(group, 'title', {}, title);
  group.addEventListener('click', () => onSelect?.({ type, id }));
  group.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    onSelect?.({ type, id });
  });
  return group;
}

function drawPipe(root, defs, id, a, b, width, tint, selected, member, detail, arrow, onSelect) {
  const deltaX = b.x - a.x, deltaY = b.y - a.y;
  const length = Math.hypot(deltaX, deltaY);
  const g = interactive(root, 'member', member.id, 'Member ' + member.id + detail, onSelect);
  g.setAttribute('aria-pressed', selected);
  if (length < 1) {
    element(g, 'circle', { cx: a.x, cy: a.y, r: width * 0.85, fill: rgb(tint), stroke: selected ? '#fff' : '#23434b' });
    return;
  }
  const ux = deltaX / length, uy = deltaY / length;
  // Keep the highlight on the upper side, including on a reversed member.
  const sign = ux < 0 || (ux === 0 && uy < 0) ? -1 : 1;
  const nx = -uy * sign, ny = ux * sign, r = width / 2;
  const gradient = element(defs, 'linearGradient', {
    id, gradientUnits: 'userSpaceOnUse',
    x1: a.x - r * nx, y1: a.y - r * ny, x2: a.x + r * nx, y2: a.y + r * ny
  });
  for (const [offset, color] of [
    [0, between(tint, [14, 39, 45], 0.34)], [0.22, between(tint, [255, 255, 255], 0.38)],
    [0.48, tint], [1, between(tint, [16, 38, 45], 0.59)]
  ]) element(gradient, 'stop', { offset, 'stop-color': rgb(color) });
  line(g, a, b, { stroke: '#081d23', 'stroke-width': width + 3, 'stroke-linecap': 'round' });
  if (selected) line(g, a, b, { stroke: '#e5ffea', 'stroke-width': width + 3, 'stroke-linecap': 'round' });
  line(g, a, b, { stroke: 'url(#' + id + ')', 'stroke-width': width, 'stroke-linecap': 'round' });
  // Rings mark segment ends. They carry no fitting or joint stiffness.
  if (length > 32) {
    for (const offset of [8, length - 8]) {
      const x = a.x + ux * offset, y = a.y + uy * offset;
      line(g, { x: x - nx * r, y: y - ny * r }, { x: x + nx * r, y: y + ny * r },
        { stroke: '#16333c', 'stroke-opacity': 0.6, 'stroke-width': 1.25 });
    }
  }
  if (arrow && length > 33) {
    const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
    element(g, 'path', {
      d: 'M-3 -3L2 0L-3 3', fill: 'none', stroke: '#102e36', 'stroke-width': 2.1,
      transform: 'translate(' + x + ' ' + y + ') rotate(' + (Math.atan2(deltaY, deltaX) * 180 / Math.PI + (arrow < 0 ? 180 : 0)) + ')'
    });
  }
  line(g, a, b, { class: 'pw-hover', stroke: '#efffff', 'stroke-opacity': 0, 'stroke-width': width + 2 });
  line(g, a, b, { stroke: 'transparent', 'stroke-width': Math.max(16, width + 4) });
}

function drawSupport(root, p, full) {
  const g = element(root, 'g', {
    transform: 'translate(' + p.x + ' ' + (p.y + 3) + ')', fill: '#1e3842',
    stroke: '#c1c9df', 'stroke-width': 1.2, 'stroke-linejoin': 'round'
  });
  element(g, 'path', { d: 'M0 0L-5.5 9H5.5ZM-8 12H8' });
  if (full) element(g, 'path', { d: 'M-7 12l-3 3m8-3l-3 3m8-3l-3 3m8-3l-3 3' });
}

function springMarker(parent, x, y, offset) {
  const g = element(parent, 'g', { transform: 'translate(' + x + ' ' + y + ')',
    'data-spring': 'true', fill: 'none', stroke: '#dab5dd', 'stroke-width': 1.4, 'stroke-linejoin': 'round' });
  if (offset) line(g, {x:0,y:0}, {x:12,y:4}, { stroke: '#dab5dd' });
  element(g, 'path', { transform: offset ? 'translate(12 0)' : '', d: 'M0 3v3l-3.4 2.2 6.8 2.2-6.8 2.2L0 16v3m-4 0h8' });
}

const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
const dot = (a, b) => a.reduce((sum, v, k) => sum + v*b[k], 0);

function deformation(model, frame) {
  if (!frame?.nodes?.length) return null;
  const nodes = new Map(model.nodes.map(n => [n.id, [n.x,n.y,n.z]]));
  const results = new Map(frame.nodes.map(n => [n.id,n]));
  let maxOffset = 0;
  const curves = model.members.map(member => {
    const a = nodes.get(member.from), b = nodes.get(member.to);
    const start = results.get(member.from), end = results.get(member.to);
    const delta = b.map((v,k) => v-a[k]), length = Math.hypot(...delta);
    const tangent = delta.map(v => v/length);
    const axialChange = dot(end.translation.map((v,k) => v-start.translation[k]), tangent);
    // In world axes, rotation cross tangent gives the transverse slope.
    const controls = [start, end].map((node, i) => {
      const slope = cross(node.rotation, tangent);
      const sign = i ? -1 : 1;
      return node.translation.map((v,k) => v + sign * (axialChange*tangent[k] + length*slope[k]) / 3);
    });
    // Cubic Bezier control displacements equivalent to a linear axial field and cubic Hermite bending.
    const offsets = [start.translation, controls[0], controls[1], end.translation];
    maxOffset = Math.max(maxOffset, ...offsets.map(offset => Math.hypot(...offset)));
    return {member,offsets};
  });
  const points = [...nodes.values()];
  const spans = [0,1,2].map(k => {
    const values = points.map(p => p[k]);
    return Math.max(...values) - Math.min(...values);
  });
  const target = 0.12 * Math.hypot(...spans) / maxOffset;
  if (!(maxOffset > 0) || !Number.isFinite(target) || !(target > 0)) return null;
  const base = 10 ** Math.floor(Math.log10(target));
  const factor = base * (target / base >= 5 ? 5 : target / base >= 2 ? 2 : 1);
  return {curves, factor};
}

function drawDeformation(root, points, shape, zoom, view, camera, height) {
  const ink = '#f3a9da';
  const group = element(root, 'g', { fill: 'none', 'pointer-events': 'none', 'aria-label': 'Deflected centerlines',
    stroke: ink, 'stroke-width': 2.1, 'stroke-linecap': 'round', 'stroke-dasharray': '5 3' });
  for (const {member,offsets} of shape.curves) {
    const a = points.get(member.from), b = points.get(member.to);
    const controls = offsets.map((offset,i) => {
      const d = project(...offset, view, camera.yaw, camera.pitch);
      return [a.x + (b.x-a.x)*i/3 + d.x*shape.factor*zoom, a.y + (b.y-a.y)*i/3 + d.y*shape.factor*zoom];
    });
    const coords = controls.map(c => c.join(' '));
    element(group, 'path', { 'data-deformed-member': member.id,
      d: 'M' + coords[0] + ' C' + coords.slice(1).join(' ') });
  }
  line(root, {x:17,y:height-9}, {x:34,y:height-9}, {stroke:ink,'stroke-width':2,'stroke-dasharray':'4 3'});
  element(root, 'text', {x:40,y:height-6,fill:ink,'font-size':10}, 'Nodal interpolation ×' + number(shape.factor));
}

function clippedId(id) {
  return id.length > 16 ? id.slice(0, 15) + '…' : id;
}

function chooseLabel(p, text, occupied, width, height) {
  const w = text.length * 6.5 + 7, h = 14;
  const positions = [[8, -11], [-w - 7, -11], [9, 17], [-w - 7, 17], [8, -27], [-w - 7, 31]];
  let choice, cost = Infinity;
  for (const [dx, dy] of positions) {
    const x = Math.max(4, Math.min(width - w - 4, p.x + dx)), y = Math.max(15, Math.min(height - 47, p.y + dy));
    const box = { left: x - 2, right: x + w, top: y - h, bottom: y + 2 };
    const overlaps = occupied.reduce((total, other) => total
      + Math.max(0, Math.min(box.right, other.right) - Math.max(box.left, other.left))
      * Math.max(0, Math.min(box.bottom, other.bottom) - Math.max(box.top, other.top)), 0);
    if (overlaps < cost) {
      choice = { x, y, box }; cost = overlaps;
      if (overlaps === 0) break;
    }
  }
  occupied.push(choice.box);
  return choice;
}

function draw(container, viewer) {
  const { state, camera } = viewer;
  const { model, structural, hydraulic, mode, selected, onSelect } = state;
  const view = state.view || 'iso';
  const width = Math.max(container.clientWidth || 700, 140);
  const height = Math.max(container.clientHeight || 365, 150);
  const keyboardFocus = container.contains(document.activeElement) ? document.activeElement.dataset : null;
  container.querySelector(':scope > svg')?.remove();
  const root = element(container, 'svg', {
    xmlns: SVG, width: '100%', height: '100%', viewBox: '0 0 ' + width + ' ' + height,
    role: 'group', 'aria-label': 'Piping geometry, ' + ({iso:'isometric',plan:'plan',front:'front'}[view] || view) + ' view',
    'font-family': 'ui-monospace, SFMono-Regular, Consolas, monospace'
  });
  root.style.display = 'block';
  root.style.background = '#102a31';
  const prefix = 'pw-view-' + (++viewportId) + '-';
  const defs = element(root, 'defs');
  element(defs, 'style', {}, '.pw-pick:focus{outline:none}.pw-pick:hover .pw-hover,.pw-pick:focus-visible .pw-hover{stroke-opacity:.45}.pw-pick:focus-visible .pw-focus-ring{stroke:#fff;stroke-width:2.5}');
  root.style.touchAction = 'none';
  addGrid(root, width, height, view, camera);
  if (!model?.nodes?.length) {
    element(root, 'text', { x: width / 2, y: height / 2, fill: '#d1e0e4', 'text-anchor': 'middle' }, 'Add nodes to view the model');
    return;
  }
  const projected = model.nodes.map(n => ({ ...project(n.x, n.y, n.z, view, camera.yaw, camera.pitch), node: n }));
  const left = Math.min(...projected.map(p => p.x)), right = Math.max(...projected.map(p => p.x));
  const top = Math.min(...projected.map(p => p.y)), bottom = Math.max(...projected.map(p => p.y));
  const margin = Math.min(56, Math.max(19, width * 0.075));
  // Holding the fit orientation fixed keeps a pipe's scale constant while it orbits.
  const fitPoints = model.nodes.map(n => project(n.x, n.y, n.z, view, camera.fitYaw, camera.fitPitch));
  const fitX = fitPoints.map(p => p.x), fitY = fitPoints.map(p => p.y);
  const spanX = Math.max(...fitX) - Math.min(...fitX), spanY = Math.max(...fitY) - Math.min(...fitY);
  const fit = Math.min(spanX ? (width - 2 * margin) / spanX : Infinity, spanY ? (height - 118) / spanY : Infinity);
  const zoom = (Number.isFinite(fit) ? fit : 1) * camera.zoom;
  const points = new Map(projected.map(p => [p.node.id, {
    ...p, x: width / 2 + camera.panX + (p.x - (left + right) / 2) * zoom,
    y: (height - 12) / 2 + camera.panY + (p.y - (top + bottom) / 2) * zoom
  }]));
  const isFlow = mode === 'hydraulic';
  const items = (isFlow ? hydraulic : structural)?.members || [];
  const fields = new Map(items.map(item => [item.id, isFlow ? item.flow : item.maxBendingStress]));
  const max = items.reduce((peak, item) => Math.max(peak, Math.abs(fields.get(item.id)) || 0), 0);
  const diameters = new Map(model.sections.map(s => [s.id, s.outerDiameter]));
  const maxOD = Math.max(...diameters.values());
  const members = model.members.map((member, i) => ({
    member, i, a: points.get(member.from), b: points.get(member.to)
  })).filter(m => m.a && m.b).sort((u, v) => (u.a.depth + u.b.depth) - (v.a.depth + v.b.depth));
  for (const {member, i, a, b} of members) {
    const value = fields.get(member.id);
    const mapped = Number.isFinite(value);
    const selectedMember = selected?.type === 'member' && selected.id === member.id;
    const stroke = Math.max(4, Math.min(11, 11 * diameters.get(member.section) / maxOD));
    const color = mapped ? valueColor(max ? Math.abs(value) / max : 0) : [123, 166, 180];
    const detail = mapped ? ', ' + (isFlow ? 'flow ' + number(value * 1000) + ' L/s' : 'peak bending stress ' + number(value / 1e6) + ' MPa') : '';
    drawPipe(root, defs, prefix + 'pipe-' + i, a, b, stroke, color, selectedMember, member, detail, isFlow ? value : 0, onSelect);
  }
  if (!isFlow && viewer.showDeformed && viewer.shape) {
    drawDeformation(root, points, viewer.shape, zoom, view, camera, height);
  }
  const occupied = [...points.values()].map(p => ({left:p.x-6, right:p.x+6, top:p.y-6, bottom:p.y+8}));
  for (const {node, x, y} of points.values()) {
    const p = { x, y };
    const chosen = selected?.type === 'node' && selected.id === node.id;
    const restrained = node.restraints.some(Boolean) || Boolean(node.supports?.length);
    const spring = node.springs?.some(k => k > 0);
    const description = (restrained ? (node.restraints.every(Boolean) ? ', fixed' : node.supports ? ', directional support' : ', restrained') : '') +
      (spring ? ', spring supported' : '') + (node.bend ? ', bend' : '') + (node.fitting ? ', ' + node.fitting.type : '');
    const g = interactive(root, 'node', node.id, 'Node ' + node.id + description, onSelect);
    g.setAttribute('aria-pressed', chosen);
    if (restrained) drawSupport(g, p, node.restraints.every(Boolean));
    if (spring) springMarker(g, x, y, restrained);
    element(g, 'circle', { cx: x, cy: y, r: 9, fill: 'transparent', class: 'pw-focus-ring', stroke: chosen ? '#f1fce4' : 'transparent', 'stroke-width': 1.5 });
    element(g, 'circle', { cx: x, cy: y, r: 4.4, fill: chosen ? '#deffd0' : '#142e36', stroke: chosen ? '#deffd0' : '#c3dfe4', 'stroke-width': 1.6 });
    if ((!chosen && points.size > 28) || x < 0 || x > width || y < 0 || y > height) continue;
    const text = clippedId(node.id);
    const location = chooseLabel(p, text, occupied, width, height);
    element(g, 'text', {
      x: location.x, y: location.y, fill: chosen ? '#efffde' : '#e0eaed',
      'font-size': 10.5, 'font-weight': chosen ? 700 : 500,
      stroke: '#102a31', 'stroke-width': 3.5, 'paint-order': 'stroke', 'stroke-linejoin': 'round'
    }, text);
  }
  const chosen = members.find(m => selected?.type === 'member' && selected.id === m.member.id);
  if (chosen) {
    const label = clippedId(chosen.member.id);
    const location = chooseLabel({x:(chosen.a.x + chosen.b.x) / 2, y:(chosen.a.y + chosen.b.y) / 2}, label, occupied, width, height);
    element(root, 'text', {
      x: location.x, y: location.y, fill: '#efffde', 'font-weight': 'bold', 'font-size': 11,
      stroke: '#102a31', 'stroke-width': 4, 'paint-order': 'stroke', 'pointer-events': 'none'
    }, label);
  }
  addLegend(root, defs, prefix + 'scale', width, height, max, isFlow, items.length > 0);
  addAxes(root, width, height, view, camera);
  if (keyboardFocus?.id) {
    const retained = [...root.querySelectorAll('.pw-pick')].find(g => g.dataset.id === keyboardFocus.id && g.dataset.type === keyboardFocus.type);
    retained?.focus({ preventScroll: true });
  }
}

function resetCamera(camera, defaultOrientation) {
  if (defaultOrientation) {
    camera.yaw = defaultYaw;
    camera.pitch = defaultPitch;
  }
  Object.assign(camera, { fitYaw: camera.yaw, fitPitch: camera.pitch, zoom: 1, panX: 0, panY: 0 });
}

function createViewer(container) {
  const camera = {};
  resetCamera(camera, true);
  const viewer = { state: null, camera, gesture: null };
  const repaint = () => draw(container, viewer);
  const orbit = (dx, dy) => {
    camera.yaw = (camera.yaw + dx) % (2 * Math.PI);
    camera.pitch = Math.max(0.04, Math.min(Math.PI / 2 - 0.04, camera.pitch + dy));
  };
  const zoomBy = factor => {
    camera.zoom = Math.max(0.15, Math.min(12, camera.zoom * factor));
    repaint();
  };
  const fit = (home = false) => { resetCamera(camera, home); repaint(); };
  const pan = (dx, dy) => { camera.panX += dx; camera.panY += dy; };
  const controls = document.createElement('div');
  controls.dataset.cameraControls = 'true';
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-label', 'Camera controls');
  controls.style.cssText = 'position:absolute;z-index:1;right:12px;top:11px;display:flex;align-items:center;background:#17343d;border:1px solid #536970;border-radius:5px;overflow:hidden';
  const makeButton = (label, title, handler) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.title = title;
    button.setAttribute('aria-label', title);
    button.textContent = label;
    button.style.cssText = 'height:27px;min-width:29px;padding:0 7px;background:transparent;border:0;color:#e3f0f3;cursor:pointer;font:12px system-ui';
    button.addEventListener('click', handler);
    controls.append(button);
    return button;
  };
  const toggle = makeButton('Deformed', 'Deformed shape. Dashed nodal interpolation over solid reference geometry.', () => {
    viewer.showDeformed = !viewer.showDeformed;
    toggle.setAttribute('aria-pressed', String(viewer.showDeformed));
    toggle.style.color = viewer.showDeformed ? '#f3a9da' : '#e3f0f3';
    repaint();
  });
  toggle.style.borderRight = '1px solid #536970';
  viewer.deformationToggle = toggle;
  makeButton('−', 'Zoom out (−)', () => zoomBy(1 / 1.25));
  makeButton('+', 'Zoom in (+)', () => zoomBy(1.25));
  makeButton('Fit', 'Fit model to view (F)', () => fit());
  const hint = document.createElement('span');
  hint.setAttribute('aria-hidden', 'true');
  hint.style.cssText = 'position:absolute;z-index:1;left:13px;top:16px;color:#c1d3d7;pointer-events:none;font:10px ui-monospace,monospace';
  viewer.hint = hint;
  container.style.position = 'relative';
  container.tabIndex = 0;
  container.setAttribute('role', 'group');
  container.setAttribute('aria-label', 'Model camera. Arrow keys orbit the 3D view. Shift and arrows pan. Plus and minus zoom. F fits the model. Home restores the initial view.');
  container.append(controls, hint);
  container.addEventListener('wheel', event => {
    if (controls.contains(event.target)) return;
    event.preventDefault();
    zoomBy(Math.exp(-Math.sign(event.deltaY) * 0.12));
  }, {passive:false});
  container.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary || controls.contains(event.target)) return;
    viewer.suppressClick = false;
    viewer.gesture = {id:event.pointerId, x:event.clientX, y:event.clientY, active:false};
  });
  container.addEventListener('pointermove', event => {
    const g = viewer.gesture;
    if (!g || g.id !== event.pointerId) return;
    const dx = event.clientX - g.x, dy = event.clientY - g.y;
    if (!g.active && Math.hypot(dx, dy) < 5) return;
    if (!g.active) {
      container.setPointerCapture(event.pointerId);
      g.active = true;
    }
    viewer.suppressClick = true;
    if (viewer.state.view === 'iso' && !event.shiftKey) orbit(-dx * 0.009, dy * 0.007);
    else pan(dx, dy);
    g.x = event.clientX; g.y = event.clientY;
    repaint();
  });
  const endDrag = event => {
    if (viewer.gesture?.id === event.pointerId) viewer.gesture = null;
  };
  container.addEventListener('pointerup', endDrag);
  container.addEventListener('pointercancel', endDrag);
  container.addEventListener('pointerleave', event => {
    if (!viewer.gesture?.active) endDrag(event);
  });
  container.addEventListener('click', event => {
    if (!viewer.suppressClick || !event.detail || controls.contains(event.target)) return;
    viewer.suppressClick = false;
    event.stopPropagation();
  }, true);
  container.addEventListener('keydown', event => {
    if (controls.contains(event.target) || event.ctrlKey || event.metaKey || event.altKey) return;
    const directions = {ArrowLeft:[-1,0], ArrowRight:[1,0], ArrowUp:[0,-1], ArrowDown:[0,1]};
    if (Object.hasOwn(directions, event.key)) {
      const [x,y] = directions[event.key];
      if (viewer.state.view === 'iso' && !event.shiftKey) orbit(x * Math.PI / 12, y * Math.PI / 12);
      else pan(x * 20, y * 20);
      repaint();
    } else if (event.key === '+' || event.key === '=') zoomBy(1.25);
    else if (event.key === '-') zoomBy(1 / 1.25);
    else if (event.key.toLowerCase() === 'f') fit();
    else if (event.key === 'Home') fit(true);
    else return;
    event.preventDefault();
  });
  if (typeof ResizeObserver !== 'undefined') {
    let width = container.clientWidth, height = container.clientHeight;
    const observer = new ResizeObserver(() => {
      if (container.clientWidth !== width || container.clientHeight !== height) {
        width = container.clientWidth; height = container.clientHeight;
        repaint();
      }
    });
    observer.observe(container);
    viewer.observer = observer;
  }
  return viewer;
}

export function renderViewport(container, state) {
  let viewer = viewers.get(container);
  if (!viewer) {
    viewer = createViewer(container);
    viewers.set(container, viewer);
  }
  if (viewer.state?.model !== state.model || viewer.state?.view !== state.view) {
    resetCamera(viewer.camera, true);
    viewer.gesture = null;
  }
  if (viewer.state?.model !== state.model) viewer.showDeformed = false;
  if (viewer.state?.structural !== state.structural || viewer.state?.model !== state.model) {
    viewer.shape = deformation(state.model, state.structural);
  }
  viewer.deformationToggle.hidden = state.mode !== 'structural' || !viewer.shape;
  viewer.deformationToggle.setAttribute('aria-pressed', String(Boolean(viewer.showDeformed)));
  viewer.deformationToggle.style.color = viewer.showDeformed ? '#f3a9da' : '#e3f0f3';
  viewer.state = state;
  viewer.hint.textContent = state.view === 'iso' ? 'Drag to orbit' : 'Drag to pan';
  if (state.view === 'iso' && container.clientWidth >= 390) viewer.hint.textContent += ' · Shift-drag to pan';
  draw(container, viewer);
}
