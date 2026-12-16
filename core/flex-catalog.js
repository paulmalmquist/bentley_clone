import { validateModel } from './model.js';

export const FLEX_FIELD_LABELS = Object.freeze({
  kind: 'Assembly type',
  manufacturer: 'Manufacturer',
  partNumber: 'Part number',
  datasheet: 'Datasheet reference',
  revision: 'Datasheet revision',
  installationLength: 'Installation length (m)',
  axialStiffness: 'Axial stiffness (N/m)',
  axialTravelRange: 'Axial travel range (m, minimum to maximum)',
  lateralStiffness: 'Lateral stiffness (N/m)',
  angularStiffness: 'Angular stiffness (N·m/rad)',
  effectiveArea: 'Effective area (m²)',
  restraint: 'Restraint configuration',
});

const recordFields = ['manufacturer', 'partNumber', 'datasheet', 'revision', 'installationLength'];
const bellowsFields = [...recordFields, 'axialStiffness', 'lateralStiffness', 'angularStiffness', 'effectiveArea', 'restraint'];

// Reports the completeness of supplier entries. All values are carried verbatim from the model.
export function flexInventory(model) {
  validateModel(model);
  const inventory = [];
  for (const member of model.members) {
    if (!Object.hasOwn(member, 'flexibleAssembly')) continue;
    const assembly = member.flexibleAssembly;
    const required = assembly.kind === 'bellows' ? bellowsFields : recordFields;
    const missing = required.filter(key =>
      !Object.hasOwn(assembly, key) || (key === 'restraint' && assembly.restraint === 'unknown'));
    const row = { member: member.id, ...assembly, missing, dataComplete: missing.length === 0 };
    if (assembly.axialTravelRange) row.axialTravelRange = [...assembly.axialTravelRange];
    inventory.push(row);
  }
  return inventory;
}
