// A supplier record marks an installed assembly. Whole-model solvers must check the
// original members before expansion, because the tube equations do not describe it.
export function assertSupportedMembers(model, analysis) {
  const assemblies = model.members.filter(m => m.flexibleAssembly);
  if (assemblies.length === 0) return;
  const locations = assemblies.map(m => m.id + ' (' + m.flexibleAssembly.kind + ')').join(', ');
  throw new Error(analysis + ' unavailable. Flexible assembly behaviour is unsupported at ' + locations +
    '. The supplier inventory and input record remain available.');
}
