import { solveFrame } from './frame.js';
import { flexInventory, FLEX_FIELD_LABELS } from './flex-catalog.js';

export const VERSION = '0.2.0';

function escape(value) {
  const chars = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value).replace(/[&<>"']/g, c => chars[c]);
}

function num(n) {
  if (!Number.isFinite(n)) throw new Error('Report contains a missing or non-finite result.');
  return String(Number(n.toPrecision(7)));
}

function table(headers, rows) {
  const head = headers.map(v => '<th scope="col">' + escape(v) + '</th>').join('');
  const body = rows.map(cells => '<tr>' + cells.map(v => '<td>' + escape(v) + '</td>').join('') + '</tr>').join('');
  return '<div class="scroll"><table><thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table></div>';
}

function structuralTables(result) {
  const movement = table(['Node','Ux (mm)','Uy (mm)','Uz (mm)','Rx (rad)','Ry (rad)','Rz (rad)'],
    result.nodes.map(n => [n.id, ...n.translation.map(x => num(x*1000)), ...n.rotation.map(num)]));
  const reactions = table(['Node','Fx (N)','Fy (N)','Fz (N)','Mx (N·m)','My (N·m)','Mz (N·m)'],
    result.nodes.map(n => [n.id, ...n.reactionForce.map(num), ...n.reactionMoment.map(num)]));
  const stresses = table(['Member','Length (m)','Peak bending (MPa)','Peak station from start (m)','Axial start (MPa)','Axial end (MPa)','Torsional shear (MPa)','Hoop (MPa)','Longitudinal pressure (MPa)'],
    result.members.map(m => [m.id,num(m.length),num(m.maxBendingStress/1e6),num(m.maxBendingStation*m.length),num(m.axialStressFrom/1e6),num(m.axialStressTo/1e6),num(m.maxTorsionalShear/1e6),num(m.hoopStress/1e6),num(m.longitudinalPressureStress/1e6)]));
  const ends = table(['Member','End','Fx (N)','Fy (N)','Fz (N)','Mx (N·m)','My (N·m)','Mz (N·m)'],
    result.members.flatMap(m => ['from','to'].map((end,i) => [m.id,end,...m.localEndForces.slice(6*i,6*i+6).map(num)])));
  const balance = result.equilibrium;
  const balanceText = balance ? '<h3>Global equilibrium</h3><p>Force residual '+num(balance.forceNorm)+
    ' N (limit '+num(balance.forceTolerance)+' N). Moment residual about '+escape(balance.originNode)+': '+
    num(balance.momentNorm)+' N·m (limit '+num(balance.momentTolerance)+' N·m). '+
    (balance.withinTolerance ? 'Within numerical tolerance.' : 'Review the residual before interpreting results.')+'</p>' : '';
  const advisories = (result.warnings ?? []).map(w => '<li>'+escape(w)+'</li>').join('');
  return balanceText+(advisories ? '<h3>Advisories</h3><ul>'+advisories+'</ul>' : '')+'<h3>Nodal movement</h3>'+movement+'<h3>Global support reactions on the piping</h3>'+reactions+
    '<h3>Nominal straight-pipe stresses</h3>'+stresses+'<h3>Member end actions in local axes</h3>'+ends;
}

function hydraulicTables(result) {
  const nodes = table(['Node','Elevation (m)','Head (m)','Gauge pressure (kPa)','Demand (L/s)'],
    result.nodes.map(n => [n.id,num(n.elevation),num(n.hydraulicHead),num(n.pressure/1000),num(n.demand*1000)]));
  const pipes = table(['Member','Flow (L/s)','Velocity (m/s)','Re','Darcy f','Regime','Head loss (m)'],
    result.members.map(p => [p.id,num(p.flow*1000),num(p.velocity),num(p.reynolds),num(p.frictionFactor),p.regime,num(p.headLoss)]));
  const warnings = result.warnings.map(w => '<li>'+escape(w)+'</li>').join('');
  return '<p>Supply at '+escape(result.sourceNode)+' delivers '+num(result.sourceFlow*1000)+' L/s. Signed flows follow the member direction.</p>'+
    (warnings ? '<ul>'+warnings+'</ul>' : '')+nodes+'<h3>Pipe flows and losses</h3>'+pipes;
}

const CHECK_NAMES = { sustained: 'Sustained (320.2)', expansion: 'Displacement stress range (319.4.4)',
  occasional: 'Occasional (302.3.6)', pressure: 'Pressure design thickness (304.1.2)' };

function codeTables(code) {
  const pressure = c => c.type === 'pressure';
  const summary = table(['Check','Type','Governing location','Value','Allowable','Ratio','Result'],
    code.checks.map(c => {
      const g = c.governing;
      const unit = pressure(c) ? v => num(v*1000)+' mm' : v => num(v/1e6)+' MPa';
      return [c.id, CHECK_NAMES[c.type], g ? g.location : '—', g ? unit(g.stress) : '—', g ? unit(g.allowable) : '—',
        g ? num(g.ratio) : '—', c.passed ? 'Pass' : 'FAIL'];
    }));
  const detail = code.checks.map(c => {
    const rows = [...c.rows].sort((a, b) => b.ratio - a.ratio);
    const body = pressure(c)
      ? table(['Section','Required t + c (mm)','Available T(1−tol) (mm)','S (MPa)','Ratio','Result'],
        rows.map(r => [r.location, num(r.stress*1000), num(r.allowable*1000), num(r.details.S/1e6), num(r.ratio), r.pass ? 'Pass' : 'FAIL']))
      : table(['Location','i_i','i_o','M_i (N·m)','M_o (N·m)','M_t (N·m)','Stress (MPa)','Allowable (MPa)','Ratio','Result'],
        rows.map(r => [r.location, num(r.details.ii), num(r.details.io), num(r.details.Mi), num(r.details.Mo), num(r.details.Mt),
          num(r.stress/1e6), num(r.allowable/1e6), num(r.ratio), r.pass ? 'Pass' : 'FAIL']));
    return '<h3>'+escape(c.id)+' · '+escape(CHECK_NAMES[c.type])+'</h3>'+body;
  }).join('');
  const warnings = code.warnings.map(w => '<li>'+escape(w)+'</li>').join('');
  return '<p><strong>'+(code.passed ? 'All checks pass.' : 'One or more checks fail.')+'</strong> ASME B31.3, SIFs from Appendix D. '+
    'Library allowables cover −254 to 38 °C only; confirm values and edition with the responsible engineer.</p>'+
    (warnings ? '<ul>'+warnings+'</ul>' : '')+summary+detail;
}

function recordPage(model,title,recordType,body) {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(model.name)} · ${escape(title)}</title><style>
*{box-sizing:border-box}body{font:15px/1.55 system-ui,sans-serif;margin:3rem auto;padding:0 1.4rem;max-width:76rem;color:#142f37}header{border-top:5px solid #126458;border-bottom:1px solid #a5b8b3;padding:1rem 0}h1{line-height:1.13;font-size:2rem}h2{margin:2.3rem 0 .5rem}h3{font-size:1rem;margin:1.5rem 0 .3rem}.scroll{overflow-x:auto}table{font:13px/1.5 ui-monospace,monospace;border-collapse:collapse;width:100%}th,td{padding:.45rem .6rem;border-bottom:1px solid #d5dfdb;text-align:right}th{background:#edf3f0}td:first-child,th:first-child{text-align:left}pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px}summary{cursor:pointer}@media print{body{margin:0;max-width:none}.scroll{overflow:visible}h2,h3{break-after:avoid}tr{break-inside:avoid}details{display:none}}</style>
<header>Pipework · ${escape(recordType)} · v${VERSION}<h1>${escape(model.name)}</h1>${model.nodes.length} nodes · ${model.members.length} members · SI · global Z upward</header>
${body}</html>`;
}

function snapshotBlock(snapshot, summary) {
  return '<details><summary>'+escape(summary)+'</summary><pre>'+escape(JSON.stringify(snapshot,null,2))+'</pre></details>';
}

function supplierReport(model, caseId, inventory, reason) {
  const blocks = inventory.map(assembly => {
    const entered = Object.entries(FLEX_FIELD_LABELS)
      .filter(([field]) => Object.hasOwn(assembly,field) && field !== 'kind')
      .map(([field,label]) => [label,assembly[field]]);
    const missing = assembly.missing.map(field => FLEX_FIELD_LABELS[field]).join(', ');
    const status = assembly.dataComplete ? 'All required supplier fields are recorded.' : 'Missing or unconfirmed: '+missing+'.';
    return '<h3>'+escape(assembly.member)+' · '+escape(assembly.kind)+'</h3><p>'+escape(status)+'</p>'+
      (entered.length ? table(['Supplier field','Recorded value'],entered) : '');
  });
  const snapshot = {version:VERSION,caseId,model,flexibleAssemblies:inventory,
    analysisStatus:'unsupported-flexible-assembly',reason,structural:null,hydraulic:null,codeCheck:null};
  const body = '<h2>Flexible assembly supplier record</h2>'+
    '<p>These entries document installed assemblies. Field completeness records data entry only.</p><p>'+escape(reason)+'</p>'+
    blocks.join('')+snapshotBlock(snapshot,'Complete model and supplier inventory (SI JSON)');
  return recordPage(model,'Flexible assembly supplier record','Supplier record',body);
}

function fitUpReport(model, loadCase, result, inventory) {
  const byMember = new Map(inventory.map(entry => [entry.member, entry]));
  const nodes = table(['Node', 'Displacement (mm)', 'Fixture reaction on assembly (N)'],
    result.nodes.map(row => [row.id, num(row.displacement * 1000), num(row.reaction)]));
  const members = table(['Member', 'Type', 'Extension (mm)', 'Axial force (N)', 'Axial rate (N/m)', 'Specified travel (mm)', 'Supplier reference'],
    result.members.map(row => {
      const record = byMember.get(row.id);
      const travel = record.axialTravelRange.map(value => num(value * 1000)).join(' to ');
      return [row.id, record.kind, num(row.extension * 1000), num(row.axialForce), num(row.axialStiffness),
        travel, [record.manufacturer, record.partNumber, record.datasheet, record.revision].join(' · ')];
    }));
  const snapshot = {version:VERSION, caseId:loadCase.id, model, analysisStatus:result.kind,
    structural:result, hydraulic:null, codeCheck:null};
  const body = '<h2>Dry axial fit-up · '+escape(loadCase.name)+'</h2>'+
    '<p>Displacements and fixture reactions follow global +'+escape(result.axis)+'. Positive member force denotes tension. '+
    'The calculation uses the recorded axial rates for an empty, guided fixture at installation temperature.</p>'+
    '<h3>Nodal movement and reactions</h3>'+nodes+'<h3>Assembly extension and force</h3>'+members+
    '<p>Sum of applied axial forces and fixture reactions = '+num(result.forceResidual)+' N.</p>'+
    snapshotBlock(snapshot,'Complete model and full-precision fit-up results (SI JSON)');
  return recordPage(model, 'Dry axial fit-up', 'Calculation record', body);
}

// The complete SI input and output travel with the report for independent review.
export function makeReport(model, caseId, structural, hydraulic, errors = {}, code = null) {
  const c = model.cases.find(c => c.id === caseId);
  if (!c) throw new Error('Choose an existing load case for the report.');
  const inventory = flexInventory(model);
  if (inventory.length) {
    // Re-evaluate the current input so a report never inherits a cached fit-up or frame result.
    let result;
    try { result = solveFrame(model, caseId); }
    catch (error) { return supplierReport(model, caseId, inventory, error.message); }
    return fitUpReport(model, c, result, inventory);
  }
  if (structural && structural.caseId !== caseId) throw new Error('The solved load case differs from the requested report.');
  const block = (value, fn, reason) => value ? fn(value) : '<p>'+escape(reason)+'</p>';
  const snapshot = {version:VERSION,caseId,model,structural:structural??null,hydraulic:hydraulic??null,codeCheck:code??null,errors};
  const body = `<h2>Structural case · ${escape(c.name)}</h2>
<p>Gravity [${c.gravity.map(num).join(', ')}] m/s² · contents ${num(c.fluidDensity)} kg/m³ · temperature change ${num(c.deltaTemperature)} K · differential wall pressure ${num(c.pressure/1000)} kPa.</p>
${block(structural,structuralTables,errors.structural || 'Structural results unavailable for this report.')}
${model.design ? '<h2>ASME B31.3 code check</h2>'+block(code,codeTables,errors.code || 'Code check unavailable for this report.') : ''}
<h2>Steady hydraulics</h2>
${block(hydraulic,hydraulicTables,errors.hydraulic || (model.hydraulics?'Hydraulic results unavailable for this report.':'Hydraulic boundary conditions were omitted.'))}
<h2>Interpretation</h2><p>Structural members are linear-elastic beams with rigid joints; bends are arcs of straight segments with the Appendix D flexibility factor. Supports are fixed restraints, bilateral ground springs, or directional supports with optional one-way action, gaps and Coulomb friction, solved by contact iteration. Prescribed support movements apply on fixed axes. Pressure enters the hoop and closed-end longitudinal stresses and, when the design block requests it, axial pressure elongation; thrust at unbalanced ends is not applied. Hydraulic pressures are calculated independently. Nodal translations exclude interior deflection between nodes. Where a design block is present, ASME B31.3 checks use Appendix D stress intensification and the stated allowables. Dynamic loads, nozzle and flange checks, and design approval are outside this analysis.</p>
${snapshotBlock(snapshot, 'Complete model and full-precision results (SI JSON)')}`;
  return recordPage(model, 'Pipework analysis', 'Calculation record', body);
}
