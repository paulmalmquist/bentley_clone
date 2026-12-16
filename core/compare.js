// Quantities are explicit so an axis, sign or unit mismatch cannot pass through a guessed column mapping.
const quantity = {
  ux_m:['nodes','translation',0], uy_m:['nodes','translation',1], uz_m:['nodes','translation',2],
  rx_rad:['nodes','rotation',0], ry_rad:['nodes','rotation',1], rz_rad:['nodes','rotation',2],
  fx_N:['nodes','reactionForce',0], fy_N:['nodes','reactionForce',1], fz_N:['nodes','reactionForce',2],
  mx_Nm:['nodes','reactionMoment',0], my_Nm:['nodes','reactionMoment',1], mz_Nm:['nodes','reactionMoment',2],
  bending_Pa:['members','maxBendingStress'], hoop_Pa:['members','hoopStress'],
  axialFrom_Pa:['members','axialStressFrom'], axialTo_Pa:['members','axialStressTo'], torsion_Pa:['members','maxTorsionalShear'],
  fitDisplacement_m:['nodes','displacement'], fitReaction_N:['nodes','reaction'],
  extension_m:['members','extension'], axialForce_N:['members','axialForce'],
  flow_m3s:['members','flow'], headLoss_m:['members','headLoss'],
  pressure_Pa:['nodes','pressure'], head_m:['nodes','hydraulicHead'],
};
const hydraulicKeys = new Set(['flow_m3s','headLoss_m','pressure_Pa','head_m']);

export function compareReference(reference, structural, hydraulic) {
  if (!reference || typeof reference.source !== 'string' || !reference.source.trim() || !Array.isArray(reference.checks) || !reference.checks.length) {
    throw new Error('A reference needs a source description and at least one check.');
  }
  const checks = reference.checks.map((check, i) => {
    const where = 'Reference row '+(i+1);
    if (!check || typeof check.id !== 'string' || !Object.hasOwn(quantity,check.quantity)) throw new Error(where+' has an invalid ID or quantity.');
    if (![check.expected,check.absoluteTolerance,check.relativeTolerance].every(Number.isFinite) ||
        check.absoluteTolerance < 0 || check.relativeTolerance < 0) throw new Error(where+' requires a finite target and nonnegative tolerances.');
    const isHydraulic = hydraulicKeys.has(check.quantity);
    if (isHydraulic ? check.case !== undefined : typeof check.case !== 'string') throw new Error(where+' has an invalid load case assignment.');
    const result = isHydraulic ? hydraulic : structural.get(check.case);
    const [kind, field, axis] = quantity[check.quantity];
    const row = result?.[kind]?.find(x => x.id === check.id);
    if (!row) throw new Error(where+' could not match '+check.id+' to the requested analysis and case.');
    const actual = axis === undefined ? row[field] : row[field]?.[axis];
    if (actual === undefined) throw new Error(where+' quantity '+check.quantity+' is unavailable for '+check.id+' in the requested analysis.');
    const error = Math.abs(actual-check.expected);
    const limit = check.absoluteTolerance+check.relativeTolerance*Math.abs(check.expected);
    if (![actual,error,limit].every(Number.isFinite)) throw new Error(where+' produced an out-of-range comparison.');
    return {...check,actual,error,limit,pass:error<=limit};
  });
  return {source:reference.source,passed:checks.every(c=>c.pass),checks};
}
