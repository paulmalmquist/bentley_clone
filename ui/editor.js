import { validateModel } from '../core/model.js';
import { FLEX_FIELD_LABELS } from '../core/flex-catalog.js';

const DOFS = ['X', 'Y', 'Z', 'Rx', 'Ry', 'Rz'];

const COLLECTIONS = {
  nodes: { title: 'Nodes', single: 'node', prefix: 'N' },
  members: { title: 'Members', single: 'member', prefix: 'P' },
  sections: { title: 'Sections', single: 'section', prefix: 'S' },
  cases: { title: 'Load cases', single: 'load case', prefix: 'LC' },
};
const TABS = { ...Object.fromEntries(Object.entries(COLLECTIONS).map(([k, v]) => [k, v.title])), hydraulics: 'Hydraulics', json: 'JSON' };

function el(tag, className, text) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text !== undefined) item.textContent = text;
  return item;
}

function action(label, onClick, variant = '') {
  const button = el('button', 'pe-action ' + variant, label);
  button.type = 'button';
  button.addEventListener('click', onClick);
  return button;
}

function optionsSelect(label, value, ids, change) {
  const select = el('select');
  for (const id of new Set([...(ids.includes(value) ? [] : [value || '']), ...ids])) {
    const option = el('option', '', id || 'Select a value');
    option.value = id;
    select.append(option);
  }
  select.value = value || '';
  select.addEventListener('change', () => change(select.value));
  return field(label, select);
}

function field(label, control) {
  control.setAttribute('aria-label', label);
  const wrapper = el('label', 'pe-field');
  wrapper.append(el('span', '', label), control);
  return wrapper;
}

function textField(label, owner, key, onChange, optional = false) {
  const inp = el('input');
  inp.type = 'text';
  inp.value = owner[key] ?? '';
  if (onChange) {
    inp.addEventListener('change', () => onChange(inp));
  } else {
    inp.addEventListener('input', () => {
      if (optional && !inp.value.trim()) delete owner[key];
      else owner[key] = inp.value;
    });
  }
  return field(label, inp);
}

// The stored value is SI. Only the input's displayed unit changes.
function numberField(label, owner, key, multiplier = 1, optional = false) {
  const inp = el('input');
  inp.type = 'number';
  inp.step = 'any';
  if (Number.isFinite(owner[key])) inp.value = Number((owner[key] * multiplier).toPrecision(15));
  inp.addEventListener('input', () => {
    if (optional && inp.value === '' && !inp.validity.badInput) delete owner[key];
    else owner[key] = Number.isFinite(inp.valueAsNumber) ? inp.valueAsNumber / multiplier : null;
  });
  return field(label, inp);
}

function sectionTitle(text) { return el('h3', 'pe-section-title', text); }

function grid(...children) {
  const box = el('div', 'pe-grid');
  box.append(...children);
  return box;
}

function vector(label, values, unit) {
  return grid(...['X', 'Y', 'Z'].map((axis, i) => numberField(label + ' ' + axis + ' (' + unit + ')', values, i)));
}

function newEntity(type, id, model) {
  switch (type) {
    case 'nodes':
      return { id, x: 0, y: 0, z: 0, restraints: Array(6).fill(false) };
    case 'members':
      return { id, from: model.nodes[0]?.id || '', to: model.nodes[1]?.id || '', section: model.sections[0]?.id || '' };
    case 'sections':
      return { id, outerDiameter: 0.1, wallThickness: 0.005, youngModulus: 200e9, poissonRatio: 0.3, density: 7850, thermalExpansion: 12e-6 };
    case 'cases':
      return { id, name: 'New load case', gravity: [0, 0, -9.80665], fluidDensity: 0, deltaTemperature: 0, pressure: 0, nodalLoads: [] };
  }
}

// Resolve references explicitly so renaming a selected entity preserves connectivity.
function references(model, type, id) {
  const refs = [];
  const add = (row, key, description) => {
    if (row?.[key] === id) refs.push({ row, key, description });
  };
  const h = model.hydraulics;
  if (type === 'nodes') {
    for (const member of model.members) {
      add(member, 'from', 'member ' + member.id);
      add(member, 'to', 'member ' + member.id);
    }
    for (const c of model.cases) {
      for (const load of c.nodalLoads) add(load, 'node', 'a load in ' + c.id);
      for (const motion of c.supportMotions || []) add(motion, 'node', 'a support motion in ' + c.id);
    }
    add(h, 'sourceNode', 'the hydraulic source');
    for (const demand of h?.demands || []) add(demand, 'node', 'a hydraulic withdrawal');
  }
  if (type === 'sections') for (const member of model.members) add(member, 'section', 'member ' + member.id);
  if (type === 'members') for (const loss of h?.minorLosses || []) add(loss, 'member', 'a minor loss');
  return refs;
}

function rowSummary(type, item) {
  switch (type) {
    case 'nodes': return [item.x, item.y, item.z].join(', ') + ' m';
    case 'members': return item.from + ' → ' + item.to;
    case 'sections': return Number((item.outerDiameter * 1000).toPrecision(6)) + ' mm OD';
    case 'cases': return item.name;
  }
}

export function openModelEditor(model, onSave, memberId) {
  let draft = structuredClone(model);
  const memberIndex = model.members.findIndex(m => m.id === memberId);
  let tab = memberIndex >= 0 ? 'members' : 'nodes';
  const selected = { nodes: 0, members: Math.max(0, memberIndex), sections: 0, cases: 0 };
  const dialog = el('dialog', 'pipe-editor');
  const heading = el('h2', '', 'Edit model');
  dialog.setAttribute('aria-label', 'Edit model');
  const header = el('header', 'pe-header');
  header.append(heading, action('Close', () => dialog.close(), 'pe-quiet'));
  const name = field('Model name', el('input'));
  const nameInput = name.querySelector('input');
  nameInput.value = draft.name;
  nameInput.addEventListener('input', () => { draft.name = nameInput.value; });
  const nameBar = el('div', 'pe-namebar');
  nameBar.append(name);
  const nav = el('nav', 'pe-tabs');
  nav.setAttribute('aria-label', 'Model inputs');
  const content = el('div', 'pe-content');
  const footer = el('footer', 'pe-footer');
  const message = el('div', 'pe-error');
  message.setAttribute('role', 'alert');
  const cancel = action('Cancel', () => dialog.close(), 'pe-quiet');
  const save = action('Save model', apply, 'pe-primary');
  footer.append(message, cancel, save);
  // Keep an invalid pending ID in the draft input until it is corrected or cancelled.
  dialog.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || button === cancel || header.contains(button)) return;
    const invalid = content.querySelector('input:invalid');
    if (invalid) {
      event.stopImmediatePropagation();
      error(invalid.validationMessage);
      invalid.reportValidity();
    }
  }, true);
  dialog.append(header, nameBar, nav, content, footer);
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  let raw;
  for (const [key, title] of Object.entries(TABS)) {
    const button = action(title, () => switchTab(key), 'pe-tab');
    button.dataset.tab = key;
    nav.append(button);
  }

  function error(messageText) { message.textContent = messageText; }

  function parseRaw() {
    if (tab !== 'json') return true;
    try {
      const parsed = JSON.parse(raw.value);
      validateModel(parsed);
      draft = parsed;
      nameInput.value = draft.name;
      return true;
    } catch (err) {
      error(err.message);
      raw.focus();
      return false;
    }
  }

  function switchTab(next) {
    if (next === tab || !parseRaw()) return;
    tab = next;
    render();
    content.scrollTop = 0;
  }

  function apply() {
    if (!parseRaw()) return;
    try {
      validateModel(draft);
      onSave(draft);
      dialog.close();
    } catch (err) { error(err.message); }
  }

  function render() {
    error('');
    content.replaceChildren();
    nameInput.disabled = tab === 'json';
    for (const button of nav.children) button.setAttribute('aria-pressed', String(button.dataset.tab === tab));
    if (tab === 'json') {
      raw = el('textarea', 'pe-raw');
      raw.spellcheck = false;
      raw.setAttribute('aria-label', 'Model JSON in SI units');
      raw.value = JSON.stringify(draft, null, 2);
      const jsonBox = el('div', 'pe-full');
      jsonBox.append(sectionTitle('Model JSON · SI units'), raw);
      content.append(jsonBox);
    } else if (tab === 'hydraulics') {
      hydraulicEditor();
    } else {
      collectionEditor();
    }
  }

  function collectionEditor() {
    const type = tab;
    const rows = draft[type];
    selected[type] = Math.min(Math.max(selected[type], 0), Math.max(rows.length - 1, 0));
    const side = el('div', 'pe-side');
    const summary = el('div', 'pe-list-head');
    summary.append(el('strong', '', COLLECTIONS[type].title), el('span', '', String(rows.length)));
    side.append(summary);
    const list = el('div', 'pe-list');
    const add = action('Add ' + COLLECTIONS[type].single, () => {
      let n = rows.length + 1;
      while (rows.some(row => row.id === COLLECTIONS[type].prefix + n)) n++;
      const id = COLLECTIONS[type].prefix + n;
      rows.push(newEntity(type, id, draft));
      selected[type] = rows.length - 1;
      render();
      content.querySelector('.pe-details input')?.focus();
    }, 'pe-add');
    function refreshList() {
      list.replaceChildren();
      rows.forEach((row, index) => {
        const button = action('', () => { selected[type] = index; render(); }, 'pe-list-item');
        button.append(el('strong', '', row.id), el('small', '', rowSummary(type, row)));
        button.setAttribute('aria-pressed', String(index === selected[type]));
        list.append(button);
      });
    }
    refreshList();
    side.append(list, add);
    const panel = el('div', 'pe-details');
    const layout = el('div', 'pe-split');
    layout.append(side, panel);
    content.append(layout);
    const row = rows[selected[type]];
    if (!row) { panel.append(el('p', 'pe-hint', 'Add a ' + COLLECTIONS[type].single + ' to begin.')); return; }
    const titleBar = el('div', 'pe-detail-head');
    const title = sectionTitle(row.id);
    titleBar.append(title, action('Remove ' + COLLECTIONS[type].single, () => {
      const refs = references(draft, type, row.id);
      if (refs.length) return error(row.id + ' is used by ' + refs[0].description + '. Reassign or remove that reference first.');
      rows.splice(selected[type], 1);
      render();
    }, 'pe-remove'));
    function refreshSummary() {
      const item = list.children[selected[type]];
      item.querySelector('strong').textContent = row.id;
      item.querySelector('small').textContent = rowSummary(type, row);
    }
    const identity = textField('ID', row, 'id', inp => {
      const id = inp.value.trim();
      if (!id || rows.some(other => other !== row && other.id === id)) {
        const reason = 'Supply a unique, nonempty ' + COLLECTIONS[type].single + ' ID.';
        inp.setCustomValidity(reason);
        error(reason);
        return;
      }
      inp.setCustomValidity('');
      for (const ref of references(draft, type, row.id)) ref.row[ref.key] = id;
      row.id = id;
      inp.value = id;
      error('');
      title.textContent = id;
      refreshSummary();
    });
    panel.append(titleBar, grid(identity));
    if (type === 'nodes') {
      panel.append(sectionTitle('Coordinates'), grid(...['x', 'y', 'z'].map(axis => numberField(axis.toUpperCase() + ' (m)', row, axis))));
      panel.append(sectionTitle('Fixed degrees of freedom'));
      const checks = el('div', 'pe-checks');
      const springValues = row.springs || Array(6).fill(0);
      const springPanel = el('details', 'pe-springs');
      const springGrid = grid();
      springPanel.open = springValues.some(k => k > 0);
      springPanel.append(el('summary', '', 'Ground springs'),
        el('p', 'pe-hint', 'Set stiffness on a free axis. Zero releases the spring.'), springGrid);
      DOFS.forEach((axis, i) => {
        const unit = i < 3 ? 'N/m' : 'N·m/rad';
        const springField = numberField('Spring ' + axis + ' (' + unit + ')', springValues, i);
        const spring = springField.querySelector('input');
        spring.min = '0';
        spring.disabled = row.restraints[i];
        spring.addEventListener('input', () => {
          if (springValues.every(k => k === 0)) delete row.springs;
          else row.springs = springValues;
        });
        springGrid.append(springField);
        const label = el('label');
        const input = el('input');
        input.type = 'checkbox';
        input.checked = row.restraints[i];
        input.addEventListener('change', () => {
          if (input.checked && springValues[i] !== 0) {
            input.checked = false;
            error('Set spring ' + axis + ' to zero before fixing this axis.');
            return;
          }
          if (!input.checked) {
            const c = draft.cases.find(c => c.supportMotions?.some(m => m.node === row.id && [...m.translation, ...m.rotation][i] !== 0));
            if (c) {
              input.checked = true;
              error('Clear the prescribed ' + axis + ' motion in ' + c.id + ' before releasing this axis.');
              return;
            }
          }
          error('');
          row.restraints[i] = input.checked;
          spring.disabled = input.checked;
        });
        label.append(input, document.createTextNode(axis));
        checks.append(label);
      });
      panel.append(checks, el('p', 'pe-hint', 'Checked axes are restrained. Rx, Ry and Rz are rotations about the global axes.'), springPanel);
    } else if (type === 'members') {
      const ids = draft.nodes.map(n => n.id);
      panel.append(sectionTitle('Connections'), grid(optionsSelect('From node', row.from, ids, v => { row.from = v; }),
        optionsSelect('To node', row.to, ids, v => { row.to = v; }),
        optionsSelect('Section', row.section, draft.sections.map(s => s.id), v => { row.section = v; })));
      flexibleAssemblyEditor(panel, row);
    } else if (type === 'sections') {
      panel.append(sectionTitle('Tube section'), grid(numberField('Outside diameter (mm)', row, 'outerDiameter', 1000),
        numberField('Wall thickness (mm)', row, 'wallThickness', 1000)));
      panel.append(sectionTitle('Material'), grid(numberField('Young’s modulus (GPa)', row, 'youngModulus', 1e-9),
        numberField('Poisson ratio', row, 'poissonRatio'), numberField('Density (kg/m³)', row, 'density'),
        numberField('Thermal expansion (1/K)', row, 'thermalExpansion')));
    } else {
      // With a design basis the case carries a metal temperature; ΔT follows from the installation temperature.
      const install = draft.design?.installTemperature;
      let temperatureField;
      if (Number.isFinite(install)) {
        if (!Number.isFinite(row.temperature)) row.temperature = install + row.deltaTemperature;
        temperatureField = numberField('Metal temperature (°C)', row, 'temperature');
        temperatureField.querySelector('input').addEventListener('input', () => {
          row.deltaTemperature = Number.isFinite(row.temperature) ? row.temperature - install : null;
        });
      } else {
        temperatureField = numberField('Temperature change (K)', row, 'deltaTemperature');
      }
      panel.append(textField('Case name', row, 'name'), sectionTitle('Operating conditions'), grid(
        numberField('Contents density (kg/m³)', row, 'fluidDensity'),
        temperatureField, numberField('Gauge pressure (kPa)', row, 'pressure', 0.001)));
      panel.append(sectionTitle('Acceleration'), vector('Gravity', row.gravity, 'm/s²'));
      panel.append(sectionTitle('Nodal loads'));
      repeatRows(panel, row.nodalLoads, 'nodal load', () => ({
        node: draft.nodes.find(n => !row.nodalLoads.some(load => load.node === n.id))?.id || draft.nodes[0]?.id || '',
        force: [0, 0, 0], moment: [0, 0, 0],
      }), (load, item) => {
        item.append(optionsSelect('Node', load.node, draft.nodes.map(n => n.id), v => { load.node = v; }),
          vector('Force', load.force, 'N'), vector('Moment', load.moment, 'N·m'));
      });
      supportMotionEditor(panel, row);
    }
    panel.addEventListener('change', refreshSummary);
  }

  function flexibleAssemblyEditor(panel, member) {
    const record = member.flexibleAssembly;
    panel.append(sectionTitle('Flexible assembly supplier record'));
    const kind = optionsSelect(FLEX_FIELD_LABELS.kind, record?.kind ?? '', record ? ['bellows', 'hose'] : ['', 'bellows', 'hose'], value => {
      member.flexibleAssembly = {...record, kind: value};
      render();
      content.querySelector('[aria-label="Assembly type"]').focus();
    });
    const names = {'': 'No flexible assembly', bellows: 'Bellows expansion joint', hose: 'Flexible hose'};
    for (const option of kind.querySelector('select').options) option.textContent = names[option.value];
    panel.append(grid(kind));
    if (!record) return;
    panel.append(el('p', 'pe-hint', 'Enter values as supplied. Leave unknown values blank.'));
    panel.append(grid(...['manufacturer', 'partNumber', 'datasheet', 'revision'].map(key =>
      textField(FLEX_FIELD_LABELS[key], record, key, null, true))));
    const properties = el('details', 'pe-springs');
    const numericKeys = ['installationLength','axialStiffness','lateralStiffness','angularStiffness','effectiveArea'];
    const restraint = optionsSelect(FLEX_FIELD_LABELS.restraint, record.restraint ?? '', ['', 'unknown', 'unrestrained', 'tied'], value => {
      if (value) record.restraint = value;
      else delete record.restraint;
    });
    restraint.querySelector('option[value=""]').textContent = 'Unspecified';
    const travel = record.axialTravelRange || [];
    const travelFields = ['Minimum axial travel (m)', 'Maximum axial travel (m)'].map((label, i) => {
      const endpoint = numberField(label, travel, i, 1, true);
      endpoint.querySelector('input').addEventListener('input', () => {
        if (travel[0] === undefined && travel[1] === undefined) delete record.axialTravelRange;
        else record.axialTravelRange = travel;
      });
      return endpoint;
    });
    properties.append(el('summary', '', 'Supplier properties · SI'),
      grid(...numericKeys.map(key => numberField(FLEX_FIELD_LABELS[key], record, key, 1, true)), restraint),
      el('p', 'pe-hint', 'Record travel from the installed length. Extension is positive and compression is negative.'),
      grid(...travelFields));
    panel.append(properties, action('Remove supplier record', () => {
      delete member.flexibleAssembly;
      render();
      content.querySelector('[aria-label="Assembly type"]').focus();
    }, 'pe-remove'));
  }

  function supportMotionEditor(panel, loadCase) {
    panel.append(sectionTitle('Prescribed support motions'));
    const motions = loadCase.supportMotions || [];
    const nodes = draft.nodes.filter(n => n.restraints.some(Boolean));
    const unused = nodes.filter(n => !motions.some(m => m.node === n.id));
    repeatRows(panel, motions, 'support motion', unused.length ? () => {
      loadCase.supportMotions = motions;
      return { node: unused[0].id, translation: [0, 0, 0], rotation: [0, 0, 0] };
    } : null, (motion, item) => {
      const node = draft.nodes.find(n => n.id === motion.node);
      const changeNode = optionsSelect('Support node', motion.node, unused.map(n => n.id), id => {
        const next = nodes.find(n => n.id === id);
        if ([...motion.translation, ...motion.rotation].some((v, i) => v !== 0 && !next.restraints[i])) {
          changeNode.querySelector('select').value = motion.node;
          error('Clear movement on axes that are free at ' + id + ' before changing the support node.');
          return;
        }
        motion.node = id;
        render();
      });
      const fields = DOFS.map((axis, i) => {
        const label = i < 3 ? 'Translation ' + axis + ' (m)' : 'Rotation ' + axis.slice(1).toUpperCase() + ' (rad)';
        const inputField = numberField(label, i < 3 ? motion.translation : motion.rotation, i % 3);
        inputField.querySelector('input').disabled = !node?.restraints[i];
        return inputField;
      });
      item.append(changeNode, grid(...fields));
    });
    if (!nodes.length) panel.append(el('p', 'pe-hint', 'Fix at least one axis on a node to prescribe its movement.'));
  }

  function repeatRows(panel, rows, noun, make, renderRow) {
    rows.forEach((row, index) => {
      const item = el('div', 'pe-subrow');
      const bar = el('div', 'pe-subhead');
      bar.append(el('strong', '', noun[0].toUpperCase() + noun.slice(1) + ' ' + (index + 1)),
        action('Remove', () => { rows.splice(index, 1); render(); }, 'pe-remove'));
      item.append(bar);
      renderRow(row, item);
      panel.append(item);
    });
    if (make) panel.append(action('Add ' + noun, () => { rows.push(make()); render(); }, 'pe-add'));
  }

  function hydraulicEditor() {
    const panel = el('div', 'pe-full');
    content.append(panel);
    const h = draft.hydraulics;
    const heading = el('div', 'pe-detail-head');
    heading.append(sectionTitle('Steady hydraulic network'));
    panel.append(heading);
    if (!h) {
      panel.append(el('p', 'pe-hint', 'Define a pressure source and outlet withdrawals for a connected tree of pipe members.'),
        action('Add hydraulic inputs', () => {
          draft.hydraulics = { sourceNode: draft.nodes[0]?.id || '', sourcePressure: 0, density: 1000,
            dynamicViscosity: 0.001, roughness: 0.000045, demands: [], minorLosses: [] };
          render();
        }, 'pe-add'));
      return;
    }
    heading.append(action('Remove hydraulic inputs', () => { delete draft.hydraulics; render(); }, 'pe-remove'));
    const nodeIds = draft.nodes.map(n => n.id);
    const memberIds = draft.members.map(m => m.id);
    panel.append(grid(optionsSelect('Source node', h.sourceNode, nodeIds, v => { h.sourceNode = v; }),
      numberField('Source gauge pressure (kPa)', h, 'sourcePressure', 0.001),
      numberField('Fluid density (kg/m³)', h, 'density'), numberField('Dynamic viscosity (Pa·s)', h, 'dynamicViscosity'),
      numberField('Absolute roughness (mm)', h, 'roughness', 1000)));
    panel.append(sectionTitle('Withdrawals'));
    repeatRows(panel, h.demands, 'withdrawal', () => ({
      node: nodeIds.find(id => id !== h.sourceNode && !h.demands.some(d => d.node === id)) || nodeIds[0] || '', flow: 0,
    }), (row, item) => {
      item.append(grid(optionsSelect('Withdrawal node', row.node, nodeIds, v => { row.node = v; }),
        numberField('Withdrawal (L/s)', row, 'flow', 1000)));
    });
    panel.append(sectionTitle('Minor losses'));
    repeatRows(panel, h.minorLosses, 'minor loss', () => ({
      member: memberIds.find(id => !h.minorLosses.some(loss => loss.member === id)) || memberIds[0] || '', k: 0,
    }), (row, item) => {
      item.append(grid(optionsSelect('Member', row.member, memberIds, v => { row.member = v; }), numberField('Loss coefficient K', row, 'k')));
    });
  }

  render();
  dialog.showModal();
  return dialog;
}
