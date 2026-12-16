import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { validateModel } from '../core/model.js';
import { solveFrame } from '../core/frame.js';
import { solveHydraulics } from '../core/hydraulics.js';
import { makeReport, VERSION } from '../core/report.js';
import { compareReference } from '../core/compare.js';
import { runCodeCheck } from '../core/b313.js';
import { flexInventory } from '../core/flex-catalog.js';
import { verifyFlexBench } from '../core/flex-bench.js';
import { auditCycles } from '../core/cycle-register.js';

const usage = `Usage: node bin/pipework.js COMMAND MODEL.json [ARG]
  validate                      Check model inputs and references.
  frame MODEL.json CASE         Print static frame or dry axial fit-up results (SI).
  hydraulics                    Print steady hydraulic results (SI).
  batch                         Solve every case and any hydraulic model.
  report MODEL.json CASE        Print a standalone HTML calculation report.
  epanet                        Write a steady hydraulic EPANET .inp to stdout.
  codecheck                     Run the model's B31.3 checks; exit status 3 if any fails.
  assemblies                    List supplier records and missing fields.
  bench MODEL.json TEST.json    Compare measured stiffness with the supplier record.
  cycles MODEL.json LOG.json    Reconcile recorded cycles by expansion check.
  compare MODEL.json REF.json   Compare named results with external targets.
Example: node bin/pipework.js frame examples/cantilever.json TIP`;
const [command, file, arg, ...rest] = process.argv.slice(2);
const json = x => console.log(JSON.stringify(x,null,2));
async function run() {
  if (command === '--help' || command === '-h') { console.log(usage); return; }
  if (!file || rest.length || !['validate','frame','hydraulics','batch','report','compare','epanet','codecheck','assemblies','bench','cycles'].includes(command)) throw new Error(usage);
  const needsArg = ['frame','report','compare','bench','cycles'].includes(command);
  if (needsArg !== (arg !== undefined)) throw new Error(usage);
  const bytes = await readFile(file);
  const model = validateModel(JSON.parse(bytes));
  const context = {version:VERSION,model:model.name,inputSha256:createHash('sha256').update(bytes).digest('hex')};
  if (command === 'validate') { json({...context,schemaVersion:model.schemaVersion,cases:model.cases.map(c=>c.id)}); return; }
  if (command === 'assemblies') { json({...context,assemblies:flexInventory(model)}); return; }
  if (command === 'bench' || command === 'cycles') {
    const sidecar = await readFile(arg);
    const record = JSON.parse(sidecar);
    const sidecarSha256 = createHash('sha256').update(sidecar).digest('hex');
    const result = command === 'bench' ? verifyFlexBench(model,record) : auditCycles(model,record);
    json({...context,sidecarSha256,...result});
    if (command === 'bench' && !result.passed) process.exitCode=2;
    return;
  }
  if (command === 'frame') { json({...context,...solveFrame(model,arg)}); return; }
  if (command === 'hydraulics') { json({...context,...solveHydraulics(model)}); return; }
  if (command === 'codecheck') {
    const result = runCodeCheck(model);
    json({...context,...result});
    if (!result.passed) process.exitCode = 3;
    return;
  }
  if (command === 'epanet') {
    const {makeEpanetInput} = await import('../core/epanet.js');
    process.stdout.write(makeEpanetInput(model)); return;
  }
  if (command === 'report') {
    if (!model.cases.some(c => c.id === arg)) throw new Error('Unknown structural case '+arg+'.');
    if (model.members.some(m => m.flexibleAssembly)) {
      console.log(makeReport(model,arg,null,null));
      return;
    }
    const errors = {};
    let frame = null, hydraulic = null;
    try { frame = solveFrame(model,arg); } catch (e) { errors.structural = e.message; }
    if (model.hydraulics) {
      try { hydraulic = solveHydraulics(model); } catch (e) { errors.hydraulic = e.message; }
    }
    let code = null;
    if (model.design) {
      try { code = runCodeCheck(model); } catch (e) { errors.code = e.message; }
    }
    if (!frame && !hydraulic) throw new Error(Object.values(errors).join(' '));
    console.log(makeReport(model,arg,frame,hydraulic,errors,code));
    if (Object.keys(errors).length) console.error('Partial report. '+Object.values(errors).join(' '));
    return;
  }
  if (command === 'compare') {
    const reference = JSON.parse(await readFile(arg,'utf8'));
    const ids = new Set((reference?.checks??[]).map(r=>r?.case).filter(id => typeof id === 'string'));
    const frames = new Map([...ids].map(id=>[id,solveFrame(model,id)]));
    const needsWater = reference?.checks?.some(r=>r?.case===undefined);
    const comparison = compareReference(reference,frames,needsWater && model.hydraulics ? solveHydraulics(model) : null);
    json({...context,...comparison});
    if (!comparison.passed) process.exitCode=2;
    return;
  }
  const structural = model.cases.map(c=>solveFrame(model,c.id));
  const hydraulic = model.hydraulics ? solveHydraulics(model) : null;
  json({...context,structural,hydraulic});
}
try { await run(); } catch(e) { console.error('Pipework: '+e.message); process.exitCode=1; }
