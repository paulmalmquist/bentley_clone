import {validateModel} from '../core/model.js';
import {solveFrame} from '../core/frame.js';
import {solveHydraulics} from '../core/hydraulics.js';
import {makeEpanetInput} from '../core/epanet.js';
import {makeReport} from '../core/report.js';
import {flexInventory, FLEX_FIELD_LABELS} from '../core/flex-catalog.js';
import {verifyFlexBench} from '../core/flex-bench.js';
import {renderCycleRegister} from './cycle-register.js';
import {runCodeCheck} from '../core/b313.js';
import {renderViewport} from './viewport.js';
import {openModelEditor} from './editor.js';

const el = id => document.getElementById(id);
const storageKey = 'pipework.workspace.v1';
const state = {
  model: null, example: null, flexRecords: [], caseId: null, mode: 'structural', view: 'iso', kind: 'node', selected: null,
  structural: null, hydraulic: null, structuralError: '', hydraulicError: '', code: null, codeError: ''
};
const MODES = ['structural', 'hydraulic', 'code'];
const CHECK_NAMES = {sustained: 'Sustained', expansion: 'Expansion range', occasional: 'Occasional', pressure: 'Pressure thickness'};
let openRequest = 0;
let benchRequest = 0;

function element(tag, className, content) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (content !== undefined) item.textContent = content;
  return item;
}

function showNotice(message = '') {
  el('notice').textContent = message;
  el('notice').hidden = !message;
}

function formatted(value, digits = 3) {
  if (!Number.isFinite(value)) return '—';
  const magnitude = Math.abs(value);
  if (magnitude && (magnitude < 0.0001 || magnitude >= 1e7)) return value.toExponential(2);
  return value.toLocaleString('en-US', {maximumSignificantDigits: digits, useGrouping: true});
}

const norm = vector => Math.hypot(...vector);
const dofLabels = ['X','Y','Z','Rx','Ry','Rz'];
const hasSprings = node => node.springs?.some(k => k > 0) ?? false;
const isSupported = node => node.restraints.some(Boolean) || hasSprings(node) || Boolean(node.supports?.length);

function supportLabel(node) {
  if (node.supports?.length) return node.supports.some(s => s.oneWay) ? 'Resting support' : 'Directional support';
  if (node.bend) return 'Bend · radius ' + formatted(node.bend.radius * 1000, 4) + ' mm';
  if (node.fitting) return 'Fitting · ' + node.fitting.type;
  if (node.restraints.every(Boolean)) return 'Fixed anchor';
  if (hasSprings(node)) return node.restraints.some(Boolean) ? 'Restraint and spring support' : 'Spring support';
  return node.restraints.some(Boolean) ? 'Restrained node' : 'Free node';
}
const currentCase = () => state.model.cases.find(c => c.id === state.caseId);
const fitUp = () => state.structural?.kind === 'dry-axial-fit-up' ? state.structural : null;
const frame = () => fitUp() ? null : state.structural;
const results = () => state.mode === 'hydraulic' ? state.hydraulic : state.mode === 'code' ? frame() : state.structural;
// Bend arcs add analysis nodes and members; lists show only what the user modelled.
const userNodes = rows => rows?.filter(n => !n.bendOf);
const userMembers = rows => rows?.filter(m => !m.bend);

function extreme(rows, measure, min = false) {
  if (!rows?.length) return null;
  return rows.reduce((best, row) => {
    const better = min ? measure(row) < measure(best) : measure(row) > measure(best);
    return better ? row : best;
  });
}

function saveWorkspace() {
  try {
    localStorage.setItem(storageKey, JSON.stringify({
      model: state.model, example: state.example, caseId: state.caseId, mode: state.mode, view: state.view
    }));
    el('save-state').textContent = 'Saved in this browser';
    el('save-state').classList.remove('warn');
  } catch {
    el('save-state').textContent = 'Browser save unavailable';
    el('save-state').classList.add('warn');
    showNotice('This browser could not save the workspace. Export JSON to keep your model.');
  }
}

function runStructure() {
  state.structural = null;
  state.structuralError = '';
  try { state.structural = solveFrame(state.model, state.caseId); }
  catch (error) { state.structuralError = error.message; }
}

function runHydraulics() {
  state.hydraulic = null;
  state.hydraulicError = '';
  if (!state.model.hydraulics) {
    state.hydraulicError = state.flexRecords.length ? 'Hydraulic analysis is unavailable for flexible assemblies.'
      : 'This model has no hydraulic boundary conditions. Add a source and outlet demands in Edit model to calculate flow and pressure.';
    return;
  }
  try { state.hydraulic = solveHydraulics(state.model); }
  catch (error) { state.hydraulicError = error.message; }
}

function runCode() {
  state.code = null;
  state.codeError = '';
  if (!state.model.design) {
    state.codeError = state.flexRecords.length ? 'B31.3 code checks are unavailable for flexible assemblies.'
      : 'This model has no design block. Add a B31.3 design block (installation temperature, materials and checks) in the JSON editor to run code checks.';
    return;
  }
  try { state.code = runCodeCheck(state.model); }
  catch (error) { state.codeError = error.message; }
}

function defaultSelection() {
  if (fitUp() && state.mode === 'structural') {
    return {type:'node', id:extreme(fitUp().nodes, n => Math.abs(n.displacement)).id};
  }
  const row = state.mode !== 'hydraulic'
    ? extreme(userNodes(frame()?.nodes), n => norm(n.translation))
    : extreme(state.hydraulic?.nodes, n => n.pressure, true);
  return {type: 'node', id: row?.id ?? state.model.nodes[0].id};
}

function setModel(model, options = {}) {
  validateModel(model);
  const existing = state.selected;
  state.model = model;
  state.example = options.example ?? null;
  state.flexRecords = flexInventory(model);
  ++benchRequest;
  el('bench-result').replaceChildren();
  el('bench-result').hidden = true;
  state.caseId = model.cases.find(c => c.id === options.caseId)?.id ?? model.cases[0].id;
  state.mode = MODES.includes(options.mode) ? options.mode : 'structural';
  state.view = ['iso', 'plan', 'front'].includes(options.view) ? options.view : 'iso';
  runStructure();
  runHydraulics();
  runCode();
  const selectedItems = existing?.type === 'member' ? model.members : model.nodes;
  state.selected = options.preserve && selectedItems.some(item => item.id === existing?.id)
    ? existing : defaultSelection();
  state.kind = state.selected.type;
  showNotice();
  saveWorkspace();
  render();
}

async function loadExample(name, startupNotice) {
  const request = ++openRequest;
  try {
    let model;
    const bundled = document.getElementById('bundled-examples');
    if (bundled) {
      model = JSON.parse(bundled.textContent)[name];
      if (!model) throw new Error('The bundled example was not found.');
    } else {
      const response = await fetch('./examples/' + name + '.json');
      if (!response.ok) throw new Error('Could not load the example (' + response.status + ').');
      model = await response.json();
    }
    if (request !== openRequest) return;
    setModel(model, {example:name});
    if (startupNotice) showNotice(startupNotice);
  } catch (error) {
    if (request !== openRequest) return;
    showNotice('Example could not be opened. ' + error.message + ' You can also import a model from JSON.');
    if (!state.model) el('model-name').textContent = 'Open a piping model';
  }
}

function activateCase(id) {
  if (id === state.caseId && state.mode !== 'hydraulic') return;
  state.caseId = id;
  if (state.mode === 'hydraulic') state.mode = 'structural';
  runStructure();
  saveWorkspace();
  render();
  [...el('case-list').children].find(item => item.dataset.caseId === id)?.focus({preventScroll:true});
}

function renderCases() {
  const list = el('case-list');
  list.replaceChildren();
  for (const c of state.model.cases) {
    const button = element('button', 'case-item', c.name);
    button.type = 'button';
    button.dataset.caseId = c.id;
    button.setAttribute('aria-pressed', String(c.id === state.caseId && state.mode !== 'hydraulic'));
    button.addEventListener('click', () => activateCase(c.id));
    list.append(button);
  }
}

function definitionList(pairs, className = '') {
  const list = element('dl', className);
  for (const [name, value] of pairs) {
    const row = element('div');
    row.append(element('dt', '', name), element('dd', '', value));
    list.append(row);
  }
  return list;
}

function renderFlexInventory() {
  const list = el('flex-list');
  list.replaceChildren();
  el('flex-inventory').hidden = !state.flexRecords.length;
  el('bench-sample').hidden = state.example !== 'flex-intake';
  for (const r of state.flexRecords) {
    const item = element('li');
    const label = (r.kind === 'bellows' ? 'Bellows' : 'Flexible hose') + ' · ' + r.member;
    const description = element('div');
    const source = [r.manufacturer, r.partNumber, r.datasheet, r.revision && 'Rev ' + r.revision].filter(Boolean);
    description.append(element('strong', '', label));
    if (source.length) description.append(element('p', '', source.join(' · ')));
    description.append(element('p', '', r.dataComplete ? 'Supplier fields entered' :
      'Missing ' + r.missing.map(key => FLEX_FIELD_LABELS[key] || key).join(', ')));
    const edit = element('button', 'button small', 'Edit record');
    edit.type = 'button';
    edit.setAttribute('aria-label', 'Edit supplier record for ' + r.member);
    edit.addEventListener('click', () => editWorkspace(r.member));
    item.append(description, edit);
    list.append(item);
  }
}

function renderBenchCheck(result) {
  const region = el('bench-result');
  const heading = element('h3','',result.passed ? 'Bench record within tolerance' : 'Bench record outside tolerance');
  const provenance = element('p','', [
    'Member ' + result.member,
    'Bench ' + result.source + ' · Rev ' + result.revision,
    'Part ' + result.partNumber,
    'Datasheet ' + result.datasheet + ' · Rev ' + result.datasheetRevision
  ].join(' / '));
  const box = element('div','table-scroll');
  const table = element('table');
  table.setAttribute('aria-label','Bench rate comparison by measurement window');
  const headers = table.createTHead().insertRow();
  for (const name of ['Axis','Rate unit','Supplier','Measured','Difference','Tolerance','Result']) {
    const cell = element('th','',name);
    cell.scope = 'col';
    headers.append(cell);
  }
  const body = table.createTBody();
  for (const c of result.checks) {
    const tr = body.insertRow();
    const values = [c.axis,c.rateUnit,c.referenceRate,c.measuredRate,c.deltaRate,c.limit,c.pass ? 'Within' : 'Outside'];
    for (const value of values) tr.insertCell().textContent = typeof value === 'number' ? formatted(value,7) : value;
  }
  box.append(table);
  region.replaceChildren(heading,provenance,box);
}

function renderInventory() {
  const m = state.model;
  const pairs = [
    ['Nodes', m.nodes.length], ['Members', m.members.length],
    ['Supported nodes', m.nodes.filter(isSupported).length],
    ['Sections', m.sections.length]
  ];
  el('inventory').replaceChildren(...definitionList(pairs).children);
  const c = currentCase();
  const h = m.hydraulics;
  const hydraulic = state.mode === 'hydraulic';
  const boundary = !h ? [['Boundary conditions','None']] : [
    ['Source node',h.sourceNode],['Source pressure',formatted(h.sourcePressure/1000) + ' kPa(g)'],
    ['Density',formatted(h.density,5) + ' kg/m³']
  ];
  const loads = fitUp() ? [
    ['Fixture', 'Dry, unpressurized'], ['Load axis', 'Global ' + fitUp().axis],
    ['Axial nodal loads', c.nodalLoads.length], ['Support movements', c.supportMotions?.length ?? 0],
    ['Force residual', formatted(fitUp().forceResidual,5) + ' N']
  ] : [
    ['Contents density', formatted(c.fluidDensity,5) + ' kg/m³'],
    Number.isFinite(c.temperature) ? ['Metal temperature', formatted(c.temperature,4) + ' °C'] : ['Temperature change', formatted(c.deltaTemperature) + ' K'],
    ['Wall pressure', formatted(c.pressure/1000) + ' kPa'],
    ['Nodal loads', c.nodalLoads.length],
    ...(c.supportMotions?.length ? [['Support movements',c.supportMotions.length]] : [])
  ];
  const d = m.design;
  const design = !d ? [['Design basis','None']] : [
    ['Code', d.code + ' · SIF App. D'], ['Installed at', formatted(d.installTemperature,4) + ' °C'], ['Checks', d.checks.length],
    ['Result', state.code ? (state.code.passed ? 'All pass' : 'Failures') : 'Unavailable']
  ];
  const code = state.mode === 'code';
  el('inputs-title').textContent = hydraulic ? 'Hydraulic inputs' : code ? 'Design basis' : 'Case inputs';
  el('case-inputs').replaceChildren(...definitionList(hydraulic ? boundary : code ? design : loads).children);
}

function metric(label, row, measure, unit, note) {
  const card = element(row ? 'button' : 'div', 'metric');
  if (row) {
    card.type = 'button';
    card.title = 'Inspect ' + note.toLowerCase() + ' ' + row.id;
    card.addEventListener('click', () => setSelection({type:note.toLowerCase(), id:row.id}));
  }
  const reading = element('div', 'metric-reading');
  reading.append(element('span', 'metric-value', row ? formatted(measure(row), 4) : '—'),
    element('span', 'metric-unit', unit));
  card.append(element('div', 'metric-label', label), reading,
    element('div', 'metric-detail', row ? note + ' ' + row.id : 'No result'));
  return card;
}

function codeLocation(row) {
  if (row.node && state.model.nodes.some(n => n.id === row.node)) return {type:'node', id:row.node};
  if (state.model.members.some(m => m.id === row.member)) return {type:'member', id:row.member};
  if (state.model.nodes.some(n => n.id === row.member)) return {type:'node', id:row.member};
  return null;
}

function checkCard(check) {
  const g = check.governing;
  const card = element(g ? 'button' : 'div', 'metric' + (check.passed ? '' : ' is-failing'));
  const target = g && codeLocation(g);
  if (target) {
    card.type = 'button';
    card.title = 'Inspect ' + g.location;
    card.addEventListener('click', () => setSelection(target));
  }
  const reading = element('div', 'metric-reading');
  reading.append(element('span', 'metric-value', g ? formatted(g.ratio, 3) : '—'),
    element('span', 'metric-unit', check.passed ? 'of allowable · pass' : 'of allowable · FAIL'));
  card.append(element('div', 'metric-label', check.id + ' · ' + CHECK_NAMES[check.type]), reading,
    element('div', 'metric-detail', g ? g.location : 'No result'));
  return card;
}

function renderMetrics() {
  const r = results();
  let cards;
  if (state.mode === 'code') {
    cards = state.code ? state.code.checks.map(checkCard) : [metric('Code check', null, null, '', '')];
  } else if (state.mode === 'structural' && fitUp()) {
    const peak = (label, rows, measure, unit, kind) =>
      metric(label, extreme(rows, row => Math.abs(measure(row))), measure, unit, kind);
    const fixed = new Set(state.model.nodes.filter(n => n.restraints['XYZ'.indexOf(r.axis)]).map(n => n.id));
    cards = [
      peak('Peak axial displacement',r.nodes,n => n.displacement*1e3,'mm','Node'),
      peak('Peak axial force',r.members,m => m.axialForce,'N','Member'),
      peak('Peak axial support reaction',r.nodes.filter(n => fixed.has(n.id)),n => n.reaction,'N','Node')
    ];
  } else if (state.mode === 'structural' && state.flexRecords.length) {
    cards = [];
  } else if (state.mode === 'structural') {
    const displacement = n => norm(n.translation) * 1e3;
    const bending = m => m.maxBendingStress / 1e6;
    const reaction = n => norm(n.reactionForce) / 1e3;
    const supported = new Set(state.model.nodes.filter(isSupported).map(n => n.id));
    cards = [
      metric('Peak node displacement', extreme(userNodes(r?.nodes), displacement), displacement, 'mm', 'Node'),
      metric('Peak nominal bending stress', extreme(userMembers(r?.members), bending), bending, 'MPa', 'Member'),
      metric('Peak support reaction', extreme(r?.nodes.filter(n => supported.has(n.id)), reaction), reaction, 'kN', 'Node')
    ];
  } else {
    const loss = m => Math.abs(m.headLoss);
    const velocity = m => Math.abs(m.velocity);
    cards = [
      metric('Lowest gauge pressure', extreme(r?.nodes, n => n.pressure, true), n => n.pressure / 1e3, 'kPa(g)', 'Node'),
      metric('Peak pipe speed', extreme(r?.members, velocity), velocity, 'm/s', 'Member'),
      metric('Largest member loss', extreme(r?.members, loss), loss, 'm', 'Member')
    ];
  }
  el('metrics').replaceChildren(...cards);
}

function setSelection(selection) {
  if (!selection || !['node','member'].includes(selection.type)) return;
  const rows = selection.type === 'member' ? state.model.members : state.model.nodes;
  if (!rows.some(x => x.id === selection.id)) return;
  state.selected = selection;
  state.kind = selection.type;
  renderSelection();
  const table = el('results-table');
  const selectedRow = table.querySelector('tr.is-selected');
  const scroll = table.parentElement;
  if (selectedRow) {
    const offset = selectedRow.offsetTop - table.offsetTop;
    if (offset < scroll.scrollTop || offset + selectedRow.offsetHeight > scroll.scrollTop + scroll.clientHeight) {
      scroll.scrollTop = Math.max(0, offset - (table.tHead?.offsetHeight || 0));
    }
  }
}

function inspectGroup(label, pairs) {
  const group = element('section','inspect-group');
  group.append(element('h4','',label), definitionList(pairs));
  return group;
}

function renderInspector() {
  const {id,type} = state.selected;
  const node = type === 'node';
  const modelRow = (node ? state.model.nodes : state.model.members).find(item => item.id === id);
  const analysis = node ? results()?.nodes : results()?.members;
  const row = analysis?.find(item => item.id === id);
  const fixture = state.mode === 'structural' ? fitUp() : null;
  const frameRow = row && state.mode !== 'hydraulic' && !fixture;
  const axes = ['X','Y','Z'];
  const head = element('div','inspector-head');
  const info = node ? supportLabel(modelRow) : modelRow.from + ' → ' + modelRow.to;
  head.append(element('div','inspector-kind ' + type, node ? 'Node' : 'Member'),
    element('h3','',id), element('div','inspector-subtitle',info));
  const groups = [head];
  if (node) {
    if (row && fixture) {
      groups.push(inspectGroup('Global ' + fixture.axis + ' · dry fit-up', [
        ['Displacement', formatted(row.displacement*1e3,5) + ' mm'],
        ['Support reaction', formatted(row.reaction,5) + ' N']
      ]));
    } else if (frameRow) {
      groups.push(inspectGroup('Displacement · mm', axes.map((a,i) => [a,formatted(row.translation[i]*1e3,5)])));
      if (isSupported(modelRow)) {
        groups.push(inspectGroup('Support reaction · kN', axes.map((a,i) => [a,formatted(row.reactionForce[i]/1e3,5)])));
      }
    } else if (row) {
      groups.push(inspectGroup('Hydraulic result', [
        ['Pressure', formatted(row.pressure/1e3,5) + ' kPa(g)'],
        ['Elevation', formatted(row.elevation) + ' m'],
        ['Hydraulic head',formatted(row.hydraulicHead,5) + ' m'], ['Demand',formatted(row.demand*1e3,5) + ' L/s']
      ]));
    }
    const supportRows = state.mode !== 'hydraulic' ? state.structural?.supports?.filter(r => r.node === id) ?? [] : [];
    if (supportRows.length) {
      groups.push(inspectGroup('Directional supports', supportRows.map(r => [
        (r.oneWay ? 'One-way ' : 'Two-way ') + '[' + r.direction.map(v => formatted(v,2)).join(', ') + ']',
        r.status + ' · N ' + formatted(r.normalForce,4) + ' N' + (Math.hypot(...r.frictionForce) ? ' · friction ' + formatted(Math.hypot(...r.frictionForce),4) + ' N' : '')
      ])));
    }
    const locked = dofLabels.filter((_,i) => modelRow.restraints[i]).join(', ');
    groups.push(inspectGroup('Geometry', [
      ['XYZ · m', [modelRow.x,modelRow.y,modelRow.z].map(x => formatted(x,4)).join(', ')],
      ['Restrained DOFs', locked || 'None']
    ]));
    if (hasSprings(modelRow)) {
      const springs = modelRow.springs.flatMap((k,i) => k > 0 ?
        [[dofLabels[i],formatted(k,6) + (i < 3 ? ' N/m' : ' N·m/rad')]] : []);
      groups.push(inspectGroup('Ground spring stiffness',springs));
    }
    const motion = state.mode !== 'hydraulic' && currentCase().supportMotions?.find(m => m.node === id);
    if (motion) {
      const prescribed = [...motion.translation,...motion.rotation].flatMap((value,i) =>
        modelRow.restraints[i] ? [[dofLabels[i],formatted(value*1000,6) + (i < 3 ? ' mm' : ' mrad')]] : []);
      groups.push(inspectGroup('Prescribed support motion',prescribed));
    }
  } else {
    if (row && fixture) {
      groups.push(inspectGroup('Axial fit-up · positive in tension', [
        ['Extension', formatted(row.extension*1e3,5) + ' mm'],
        ['Axial force', formatted(row.axialForce,5) + ' N'],
        ['Axial stiffness', formatted(row.axialStiffness,5) + ' N/m']
      ]));
    } else if (frameRow) {
      groups.push(inspectGroup('Nominal stress · MPa', [
        ['Peak bending', formatted(row.maxBendingStress/1e6,5)], ['Hoop', formatted(row.hoopStress/1e6,5)],
        ['Longitudinal pressure', formatted(row.longitudinalPressureStress/1e6,5)],
        ['Axial at ' + modelRow.from,formatted(row.axialStressFrom/1e6,5)],
        ['Axial at ' + modelRow.to,formatted(row.axialStressTo/1e6,5)],
        ['Peak torsional shear',formatted(row.maxTorsionalShear/1e6,5)]
      ]));
    } else if (row) {
      groups.push(inspectGroup('Hydraulic result', [
        ['Flow',formatted(row.flow*1e3,5) + ' L/s'], ['Velocity',formatted(row.velocity,5)+' m/s'],
        ['Reynolds number',formatted(row.reynolds,5)], ['Darcy factor',formatted(row.frictionFactor,5)],
        ['Head loss', formatted(row.headLoss,5)+' m'], ['Regime', row.regime]
      ]));
    }
    if (frameRow) {
      groups.push(inspectGroup('Peak bending location', [
        ['From ' + modelRow.from,formatted(row.maxBendingStation * row.length,5) + ' m'],
        ['Member length',formatted(row.length,5) + ' m']
      ]));
    }
    const assembly = modelRow.flexibleAssembly;
    if (assembly) {
      groups.push(inspectGroup('Supplier record', [
        ['Assembly', assembly.kind === 'bellows' ? 'Bellows' : 'Flexible hose'],
        ['Part number', assembly.partNumber ?? 'Unspecified'],
        ['Restraint', assembly.restraint ?? 'Unspecified']
      ]));
    } else {
      const section = state.model.sections.find(s => s.id === modelRow.section);
      groups.push(inspectGroup('Pipe section', [
        ['Section', modelRow.section], ['Outside diameter', formatted(section.outerDiameter*1e3,5) + ' mm'],
        ['Wall thickness', formatted(section.wallThickness*1e3,5) + ' mm']
      ]));
    }
  }
  if (frameRow) {
    const extra = element('details','inspect-extra');
    extra.append(element('summary','',node ? 'Rotations and moments' : 'Local end actions'));
    if (node) {
      extra.append(inspectGroup('Rotation · mrad',axes.map((a,i) => [a,formatted(row.rotation[i]*1e3,5)])));
      if (isSupported(modelRow)) {
        extra.append(inspectGroup('Support moment · N·m',axes.map((a,i) => [a,formatted(row.reactionMoment[i],5)])));
      }
    } else {
      for (const [i, end] of [modelRow.from, modelRow.to].entries()) {
        const offset = i * 6;
        const pairs = ['Fx · N','Fy · N','Fz · N','Mx · N·m','My · N·m','Mz · N·m']
          .map((label,j) => [label,formatted(row.localEndForces[offset+j],5)]);
        extra.append(inspectGroup('At ' + end, pairs));
      }
    }
    groups.push(extra);
  }
  if (state.mode === 'code' && state.code) {
    const mine = state.code.checks.flatMap(c => {
      const rows = c.rows.filter(r => { const t = codeLocation(r); return t?.type === type && t.id === id; });
      const worst = extreme(rows, r => r.ratio);
      return worst ? [[c.id, formatted(worst.ratio,3) + (worst.pass ? ' · pass' : ' · FAIL')]] : [];
    });
    if (mine.length) groups.splice(1, 0, inspectGroup('Code check · worst ratio here', mine));
  }
  el('inspector').replaceChildren(...groups);
}

function tableDefinition() {
  if (state.mode === 'hydraulic') {
    return state.kind === 'node'
      ? [['Pressure · kPa(g)', n => n.pressure/1e3],['Elevation · m', n => n.elevation]]
      : [['Flow · L/s', m => m.flow*1e3],['Velocity · m/s', m => m.velocity],
         ['Reynolds no.', m => m.reynolds],['Darcy factor', m => m.frictionFactor],['Head loss · m', m => m.headLoss]];
  }
  if (fitUp()) {
    const axis = fitUp().axis;
    return state.kind === 'node'
      ? [['Displacement ' + axis + ' · mm', n => n.displacement*1e3],['Reaction ' + axis + ' · N', n => n.reaction]]
      : [['Extension · mm', m => m.extension*1e3],['Axial force · N', m => m.axialForce],['Axial stiffness · N/m', m => m.axialStiffness]];
  }
  if (state.flexRecords.length) return [];
  if (state.kind === 'member') {
    return [['Peak bending · MPa', m => m.maxBendingStress/1e6],
      ['Peak |axial| · MPa', m => m.maxAxialStress/1e6],['Torsional shear · MPa', m => m.maxTorsionalShear/1e6],
      ['Hoop · MPa', m => m.hoopStress/1e6],['Length · m', m => m.length]];
  }
  return [['Resultant · mm', n => norm(n.translation)*1e3], ...['X','Y','Z'].map((axis,i) =>
    ['U' + axis.toLowerCase() + ' · mm', n => n.translation[i]*1e3]),
    ['Reaction · kN', n => norm(n.reactionForce)/1e3]];
}

function renderCodeTable(table) {
  const head = element('thead');
  const headerRow = element('tr');
  for (const title of ['Check','Location','Value','Allowable','Ratio','Result']) {
    const cell = element('th','',title);
    cell.scope = 'col';
    headerRow.append(cell);
  }
  head.append(headerRow);
  const body = element('tbody');
  const rows = (state.code?.checks ?? []).flatMap(c => c.rows.map(r => ({check:c, row:r})))
    .sort((a, b) => b.row.ratio - a.row.ratio).slice(0, 300);
  for (const {check, row} of rows) {
    const target = codeLocation(row);
    const selected = target && state.selected.type === target.type && state.selected.id === target.id;
    const item = element('tr', (selected ? 'is-selected ' : '') + (row.pass ? '' : 'is-failing'));
    const thickness = check.type === 'pressure';
    const value = v => thickness ? formatted(v*1e3,4) + ' mm' : formatted(v/1e6,4) + ' MPa';
    const first = element('td');
    const button = element('button', 'row-select', check.id);
    button.type = 'button';
    button.setAttribute('aria-label', 'Inspect ' + row.location);
    first.append(button);
    item.append(first, element('td','',row.location), element('td','',value(row.stress)), element('td','',value(row.allowable)),
      element('td','',formatted(row.ratio,3)), element('td','',row.pass ? 'Pass' : 'FAIL'));
    if (target) item.addEventListener('click', () => setSelection(target));
    body.append(item);
  }
  if (!rows.length) {
    const empty = element('td','empty', state.codeError || 'No code check rows.');
    empty.colSpan = 6;
    const tr = element('tr');
    tr.append(empty);
    body.append(tr);
  }
  table.replaceChildren(head, body);
  el('results-detail').textContent = 'ASME B31.3 · all checks, highest ratio first';
}

function renderTable() {
  const table = el('results-table');
  el('table-controls').hidden = state.mode === 'code';
  if (state.mode === 'code') { renderCodeTable(table); return; }
  const columns = tableDefinition();
  const result = results();
  const member = state.kind === 'member';
  const rows = (member ? userMembers(result?.members) : userNodes(result?.nodes)) ?? [];
  const head = element('thead');
  const headerRow = element('tr');
  for (const title of [member ? 'Member' : 'Node', ...columns.map(([name]) => name)]) {
    const cell = element('th','',title);
    cell.scope = 'col';
    headerRow.append(cell);
  }
  head.append(headerRow);
  const body = element('tbody');
  for (const row of rows) {
    const item = element('tr', state.selected.type === state.kind && state.selected.id === row.id ? 'is-selected' : '');
    const first = element('td');
    const button = element('button', 'row-select', row.id);
    button.type = 'button';
    button.setAttribute('aria-label', 'Inspect ' + state.kind + ' ' + row.id);
    button.setAttribute('aria-pressed', String(item.classList.contains('is-selected')));
    first.append(button);
    item.append(first, ...columns.map(([, fn]) => element('td','',formatted(fn(row),5))));
    item.addEventListener('click', event => {
      const keyboard = event.detail === 0;
      setSelection({type: state.kind,id: row.id});
      if (keyboard) table.querySelector('tr.is-selected button')?.focus({preventScroll:true});
    });
    body.append(item);
  }
  if (!rows.length) {
    const empty = element('td','empty','No solved results for this analysis.');
    empty.colSpan = columns.length + 1;
    const tr = element('tr');
    tr.append(empty);
    body.append(tr);
  }
  table.replaceChildren(head,body);
  el('results-detail').textContent = state.mode === 'structural'
    ? currentCase().name + (fitUp() ? (member ? ' · tension positive' : ' · global ' + fitUp().axis) : '')
    : 'Steady flow';
  el('table-controls').hidden = false;
}

function setPressed(selector, property, value) {
  for (const item of document.querySelectorAll(selector)) {
    item.setAttribute('aria-pressed', String(item.dataset[property] === value));
  }
}

function renderSelection() {
  const {model,hydraulic,view,selected} = state;
  const mode = state.mode === 'code' ? 'structural' : state.mode;
  renderViewport(el('viewport'),{model,structural:frame(),hydraulic,mode,view,selected,onSelect:setSelection});
  renderInspector();
  setPressed('[data-kind]', 'kind', state.kind);
  renderTable();
}

function render() {
  el('model-name').textContent = state.model.name;
  document.title = state.model.name + ' · Pipework';
  renderCases();
  renderInventory();
  renderFlexInventory();
  renderCycleRegister(el('cycle-register'),state.model,state.mode === 'code');
  setPressed('[data-mode]', 'mode', state.mode);
  setPressed('[data-view]', 'view', state.view);
  renderMetrics();
  const structuralMethod = fitUp() ? 'Dry axial fit-up · unpressurized · global ' + fitUp().axis
    : state.flexRecords.length ? 'Model geometry · supplier records' : 'Beams with bend flexibility · contact supports · nominal stresses';
  el('model-method').textContent = {structural: structuralMethod,
    hydraulic: 'Steady liquid · single-source tree', code: 'ASME B31.3 · Appendix D SIFs · ' + currentCase().name}[state.mode];
  const balanceFailed = state.structural?.equilibrium?.withinTolerance === false;
  const equilibriumWarning = balanceFailed ? 'Global force or moment balance exceeds numerical tolerance. Review the residuals in the calculation report.' : '';
  const message = state.mode === 'structural' ? (state.structuralError || equilibriumWarning)
    : state.mode === 'code' ? state.codeError : state.hydraulicError;
  el('analysis-status').textContent = message;
  el('analysis-status').hidden = !message;
  const warnings = (state.mode === 'hydraulic' ? state.hydraulic?.warnings : state.mode === 'code' ? state.code?.warnings : state.structural?.warnings) ?? [];
  const noun = {hydraulic: 'hydraulic', structural: 'structural', code: 'code check'}[state.mode];
  const details = el('analysis-advisories');
  details.hidden = !warnings.length;
  details.querySelector('summary').textContent = warnings.length + ' ' + noun + (warnings.length === 1 ? ' advisory' : ' advisories');
  details.querySelector('ul').replaceChildren(...warnings.map(w => element('li','',w)));
  el('export-epanet').hidden = state.mode !== 'hydraulic';
  el('export-epanet').disabled = !state.hydraulic;
  renderSelection();
  el('edit-model').disabled = false;
  el('export-model').disabled = false;
  el('export-report').textContent = state.flexRecords.length && !fitUp() ? 'Export supplier record' : 'Export report';
  el('export-report').disabled = !state.structural && !state.hydraulic && !state.flexRecords.length;
}

function download(text, type, name) {
  const url = URL.createObjectURL(new Blob([text],{type}));
  const link = element('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url),1000);
}

function filename() {
  return state.model.name.normalize('NFKD').replace(/[^a-z0-9]+/gi,'-').replace(/^-|-$/g,'').toLowerCase() || 'pipework-model';
}

el('example').addEventListener('change', event => {
  const selected = event.target.value;
  event.target.value = '';
  if (selected) loadExample(selected);
});

async function checkBenchRecord(read) {
  const request = ++benchRequest;
  const region = el('bench-result');
  region.hidden = false;
  region.textContent = 'Reading bench record…';
  try {
    const record = JSON.parse(await read());
    if (request !== benchRequest) return;
    renderBenchCheck(verifyFlexBench(state.model, record));
  } catch (error) {
    if (request === benchRequest) region.textContent = 'Bench record could not be checked. ' + error.message;
  }
}
el('bench-open').addEventListener('click', () => el('bench-file').click());
el('bench-file').addEventListener('change', event => {
  const [file] = event.target.files;
  event.target.value = '';
  if (file) checkBenchRecord(() => {
    if (file.size > 4 * 1024 * 1024) throw new Error('The file exceeds 4 MiB.');
    return file.text();
  });
});
el('bench-sample').addEventListener('click', () => {
  if (state.example !== 'flex-intake') return;
  checkBenchRecord(async () => {
    const bundled = document.getElementById('bundled-bench');
    if (bundled) return bundled.textContent;
    const response = await fetch('./examples/flex-intake-bench.json');
    if (!response.ok) throw new Error('Could not read the sample measurement record.');
    return response.text();
  });
});

el('import-model').addEventListener('click',() => el('file-input').click());
el('file-input').addEventListener('change', async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  const request = ++openRequest;
  try {
    if (file.size > 4 * 1024 * 1024) throw new Error('The file exceeds 4 MiB.');
    const model = JSON.parse(await file.text());
    if (request !== openRequest) return;
    setModel(model);
  } catch (error) {
    if (request === openRequest) showNotice('Import failed. ' + error.message);
  }
});

function editWorkspace(memberId) {
  if (!state.model) return;
  openModelEditor(state.model, model => {
    ++openRequest;
    setModel(model, {caseId:state.caseId,mode:state.mode,view:state.view,preserve:true});
  }, memberId);
}
el('edit-model').addEventListener('click', () => editWorkspace());

el('export-model').addEventListener('click', () => {
  download(JSON.stringify(state.model,null,2) + '\n', 'application/json', filename() + '.json');
});
el('export-epanet').addEventListener('click', () => {
  try {
    const inp = makeEpanetInput(state.model);
    download(inp,'text/plain;charset=utf-8',filename() + '.inp');
  } catch (error) { showNotice('EPANET export failed. ' + error.message); }
});
el('export-report').addEventListener('click', () => {
  try {
    const report = makeReport(state.model,state.caseId,state.structural,state.hydraulic, {
      structural:state.structuralError, hydraulic:state.hydraulicError, code:state.codeError
    }, state.code);
    download(report, 'text/html;charset=utf-8', filename() + '-report.html');
  } catch (error) { showNotice('Report export failed. ' + error.message); }
});

for (const button of document.querySelectorAll('[data-mode]')) {
  button.addEventListener('click', () => {
    if (!state.model || state.mode === button.dataset.mode) return;
    state.mode = button.dataset.mode;
    saveWorkspace();
    render();
  });
}

for (const button of document.querySelectorAll('[data-view]')) {
  button.addEventListener('click', () => {
    if (!state.model) return;
    state.view = button.dataset.view;
    setPressed('[data-view]', 'view', state.view);
    saveWorkspace();
    renderSelection();
  });
}

for (const button of document.querySelectorAll('[data-kind]')) {
  button.addEventListener('click', () => {
    if (!state.model) return;
    const type = button.dataset.kind;
    const options = type === 'node' ? state.model.nodes : state.model.members;
    setSelection(state.selected?.type === type ? state.selected : {type, id: options[0].id});
  });
}

async function start() {
  let startupNotice;
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved) {
      const entry = JSON.parse(saved);
      setModel(entry.model,entry);
      return;
    }
  } catch (error) {
    startupNotice = 'Could not restore the previous workspace. ' + error.message;
  }
  await loadExample('cooling-water', startupNotice);
}
start();
