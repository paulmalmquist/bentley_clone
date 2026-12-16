// Audit the solution by summing physical loads in global space, independently of the assembled stiffness matrix.
export function checkEquilibrium(model, loadCase, nodeResults) {
  const nodes = new Map(model.nodes.map(n => [n.id,n]));
  const sections = new Map(model.sections.map(s => [s.id,s]));
  const origin = model.nodes[0];
  const resultant = [0,0,0], moment = [0,0,0];
  let forceScale = 0, momentScale = 0;
  function add(point, force, couple) {
    const [x,y,z] = [point.x-origin.x,point.y-origin.y,point.z-origin.z];
    const arm = [y*force[2]-z*force[1], z*force[0]-x*force[2], x*force[1]-y*force[0]];
    for (let i=0;i<3;i++) { resultant[i]+=force[i]; moment[i]+=arm[i]+couple[i]; }
    forceScale += Math.hypot(...force);
    momentScale += Math.hypot(...arm)+Math.hypot(...couple);
  }
  for (const load of loadCase.nodalLoads) add(nodes.get(load.node),load.force,load.moment);
  for (const member of model.members) {
    const a = nodes.get(member.from), b = nodes.get(member.to), s = sections.get(member.section);
    const length = Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z);
    const middle = {x:a.x+(b.x-a.x)/2,y:a.y+(b.y-a.y)/2,z:a.z+(b.z-a.z)/2};
    const bore = s.outerDiameter-2*s.wallThickness;
    const metalArea = Math.PI*s.wallThickness*(s.outerDiameter-s.wallThickness);
    const mass = length*(s.density*metalArea+loadCase.fluidDensity*Math.PI*bore*bore/4)*(member.weightScale ?? 1);
    add(middle,loadCase.gravity.map(g=>mass*g),[0,0,0]);
  }
  for (const n of nodeResults) add(nodes.get(n.id),n.reactionForce,n.reactionMoment);
  const forceNorm = Math.hypot(...resultant), momentNorm = Math.hypot(...moment);
  if (![forceNorm,momentNorm,forceScale,momentScale].every(Number.isFinite)) {
    throw new Error('Global equilibrium calculation exceeds the numeric range of this model.');
  }
  const forceTolerance = 1e-5 + 1e-8*forceScale;
  const momentTolerance = 1e-5 + 1e-8*momentScale;
  return {originNode:origin.id,forceResidual:resultant,momentResidual:moment,forceNorm,momentNorm,
    forceTolerance,momentTolerance,withinTolerance:forceNorm<=forceTolerance && momentNorm<=momentTolerance};
}
