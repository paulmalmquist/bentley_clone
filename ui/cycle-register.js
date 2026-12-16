import { auditCycles } from '../core/cycle-register.js';

const displayedModel = new WeakMap();

function element(tag, text, className) {
  const item = document.createElement(tag);
  if (text !== undefined) item.textContent = text;
  if (className) item.className = className;
  return item;
}

function showCounts(panel, audit) {
  const wrapper = element('div', undefined, 'table-scroll');
  const table = element('table');
  table.setAttribute('aria-label', 'Counts by expansion range');
  const header = table.createTHead().insertRow();
  for (const title of ['Range', 'Cases', 'Configured', 'Observed', 'Observed − configured']) {
    const cell = element('th', title);
    cell.scope = 'col';
    header.append(cell);
  }
  const body = table.createTBody();
  const sources = element('div', undefined, 'cycle-sources');
  for (const range of audit.ranges) {
    const row = body.insertRow();
    for (const v of [range.check, range.cases.join(' ↔ '), range.configuredCycles,
      range.hasRecords ? range.recordedCycles : 'No records', range.hasRecords ? range.difference : '—']) {
      row.insertCell().textContent = v;
    }
    if (!range.hasRecords) continue;
    const details = element('details');
    details.append(element('summary', range.check + ' · source records (' + range.entries.length + ')'));
    details.addEventListener('toggle', () => {
      if (!details.open || details.querySelector('ul')) return;
      const list = element('ul');
      for (const entry of range.entries) {
        list.append(element('li', entry.id + ' · ' + entry.cycles + ' cycles · ' + entry.source));
      }
      details.append(list);
    });
    sources.append(details);
  }
  wrapper.append(table);
  panel.replaceChildren(wrapper, sources);
}

export function renderCycleRegister(container, model, active) {
  if (displayedModel.get(container) !== model) {
    displayedModel.set(container, model);
    container.replaceChildren();
  }
  container.hidden = !active || !model?.design?.checks.some(c => c.type === 'expansion');
  if (container.hidden || container.childElementCount) return;

  const heading = element('div', undefined, 'panel-heading');
  const button = element('button', 'Import cycle register', 'button small');
  button.type = 'button';
  const input = element('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.hidden = true;
  button.addEventListener('click', () => input.click());
  heading.append(element('h2', 'Expansion cycle register'), button, input);
  const note = element('p', 'Compare observed cycle counts with the configured counts for each range. Differences are bookkeeping quantities. Remaining fatigue life requires a separate analysis.', 'flex-note');
  const status = element('p', 'Select a local register JSON file.', 'flex-note');
  status.setAttribute('role', 'status');
  const results = element('div');
  container.append(heading, note, status, results);

  let revision = 0;
  input.addEventListener('change', async () => {
    const file = input.files[0];
    if (!file) return;
    input.value = '';
    const request = ++revision;
    results.replaceChildren();
    status.textContent = 'Reading ' + file.name + '…';
    try {
      if (file.size > 4 * 1024 * 1024) throw new Error('The file exceeds 4 MiB.');
      const data = JSON.parse(await file.text());
      if (displayedModel.get(container) !== model || revision !== request) return;
      const audit = auditCycles(model, data);
      showCounts(results, audit);
      status.textContent = file.name + ' · ' + audit.entryCount + ' source records';
    } catch (e) {
      if (displayedModel.get(container) !== model || revision !== request) return;
      status.textContent = 'Register could not be loaded. ' + e.message;
    }
  });
}
