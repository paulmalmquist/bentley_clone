// Temperature-dependent material data for B31.3 analysis. SI units, temperatures in °C.
//
// Provenance (read before relying on a number):
// - Basic allowable stress S is given only from the material's minimum temperature up to 38 °C
//   (100 °F). It is derived from the ASTM specified minimum tensile (ST) and yield (SY) strengths
//   with the B31.3 302.3.2 room-temperature basis, S = min(ST/3, 2·SY/3). Below room temperature
//   B31.3 does not raise S. Above 38 °C, add the values of Table A-1 of your edition through a
//   custom material (`base` plus `allowable`); the check refuses to extrapolate.
// - Thermal strain below 20 °C uses the NIST cryogenic polynomial fits for 304 stainless steel
//   and 6061-T6 aluminium (valid 4–300 K). Above 20 °C, and for carbon steel, it uses typical
//   mean coefficients from 21 °C. Modulus tables are typical values for each material group.
//   Verify both against ASME BPVC Section II Part D for qualification work.

const KSI = 6.894757e6;
const KELVIN = 273.15;
export const REFERENCE_TEMPERATURE = 21;

// NIST cryogenic material properties: (L_T − L_293)/L_293 = Σ c_i T^i, ×1e-5, T in kelvin.
const NIST = {
  stainless304: [-2.9554e2, -3.9811e-1, 9.2683e-3, -2.0261e-5, 1.7127e-8],
  aluminium6061: [-4.1277e2, -3.0389e-1, 8.7696e-3, -9.9821e-6, 0],
};
const nist = (c, celsius) => {
  const t = Math.max(4, celsius + KELVIN);
  return c.reduceRight((v, ci) => v * t + ci, 0) * 1e-5;
};

// Build ε(T) relative to 21 °C: the NIST fit at and below 20 °C, mean coefficients above.
function strainTable(fit, meanAbove, below) {
  const rows = [];
  const atReference = fit ? nist(fit, REFERENCE_TEMPERATURE) : 0;
  if (fit) {
    for (const t of [-269, -253, -240, -220, -196, -183, -160, -130, -100, -70, -40, -20, 0, 20]) {
      rows.push([t, nist(fit, t) - atReference]);
    }
  } else {
    for (const [t, alpha] of below) rows.push([t, alpha * (t - REFERENCE_TEMPERATURE)]);
  }
  rows.push([REFERENCE_TEMPERATURE, 0]);
  for (const [t, alpha] of meanAbove) rows.push([t, alpha * (t - REFERENCE_TEMPERATURE)]);
  return rows;
}

const GPA = 1e9;
const austeniticModulus = [[-269, 210], [-198, 209], [-129, 205], [-73, 201], [21, 195], [93, 190], [149, 186], [204, 183], [260, 178], [316, 174], [427, 166]]
  .map(([t, e]) => [t, e * GPA]);
const carbonModulus = [[-198, 216], [-129, 212], [-73, 208], [21, 203], [93, 199], [149, 195], [204, 191], [260, 188], [316, 184], [427, 174]]
  .map(([t, e]) => [t, e * GPA]);
const aluminiumModulus = [[-269, 78], [-198, 76.5], [-129, 74.5], [-73, 72.4], [21, 69], [93, 66.2], [149, 63.4], [204, 60]]
  .map(([t, e]) => [t, e * GPA]);

const austeniticStrain = strainTable(NIST.stainless304, [[93, 16.0e-6], [204, 16.7e-6], [316, 17.3e-6], [427, 17.8e-6]]);
const aluminiumStrain = strainTable(NIST.aluminium6061, [[93, 23.6e-6], [204, 24.5e-6]]);
const carbonStrain = strainTable(null, [[93, 11.7e-6], [204, 12.2e-6], [316, 12.8e-6], [427, 13.3e-6]],
  [[-198, 9.0e-6], [-129, 9.9e-6], [-73, 10.6e-6], [-29, 11.0e-6]]);

const roomAllowable = (tensileKsi, yieldKsi) => Math.min(tensileKsi / 3, 2 * yieldKsi / 3) * KSI;
function austenitic(id, name, tensileKsi, yieldKsi) {
  const s = roomAllowable(tensileKsi, yieldKsi);
  return { id, name, group: 'austenitic stainless steel', density: 8000, poissonRatio: 0.29,
    minTemperature: -254, tensileStrength: tensileKsi * KSI, yieldStrength: yieldKsi * KSI,
    modulus: austeniticModulus, thermalStrain: austeniticStrain, allowable: [[-254, s], [38, s]] };
}

export const MATERIALS = Object.freeze(Object.fromEntries([
  austenitic('A312-TP304', 'ASTM A312 TP304 seamless pipe', 75, 30),
  austenitic('A312-TP304L', 'ASTM A312 TP304L seamless pipe', 70, 25),
  austenitic('A312-TP316', 'ASTM A312 TP316 seamless pipe', 75, 30),
  austenitic('A312-TP316L', 'ASTM A312 TP316L seamless pipe', 70, 25),
  austenitic('A269-TP316L', 'ASTM A269 TP316L seamless tubing', 70, 25),
  { id: 'A106-B', name: 'ASTM A106 Grade B seamless carbon steel pipe', group: 'carbon steel', density: 7850,
    poissonRatio: 0.3, minTemperature: -29, tensileStrength: 60 * KSI, yieldStrength: 35 * KSI,
    modulus: carbonModulus, thermalStrain: carbonStrain, allowable: [[-29, roomAllowable(60, 35)], [38, roomAllowable(60, 35)]] },
  { id: 'B241-6061-T6', name: 'ASTM B241 6061-T6 seamless aluminium pipe', group: 'aluminium', density: 2700,
    poissonRatio: 0.33, minTemperature: -269, tensileStrength: 38 * KSI, yieldStrength: 35 * KSI,
    modulus: aluminiumModulus, thermalStrain: aluminiumStrain, allowable: [[-269, roomAllowable(38, 35)], [38, roomAllowable(38, 35)]] },
  { id: 'B241-6061-T6-WELDED', name: 'ASTM B241 6061-T6, welded (annealed-zone strength)', group: 'aluminium', density: 2700,
    poissonRatio: 0.33, minTemperature: -269, tensileStrength: 24 * KSI, yieldStrength: 15 * KSI,
    modulus: aluminiumModulus, thermalStrain: aluminiumStrain, allowable: [[-269, roomAllowable(24, 15)], [38, roomAllowable(24, 15)]] },
].map(m => [m.id, Object.freeze(m)])));

// Linear interpolation in a [[x, y], ...] table sorted by x. Returns undefined outside the table.
export function interpolate(table, x) {
  if (!table?.length || !Number.isFinite(x)) return undefined;
  if (x < table[0][0] - 1e-9 || x > table.at(-1)[0] + 1e-9) return undefined;
  for (let i = 1; i < table.length; i++) {
    const [x1, y1] = table[i];
    if (x <= x1 + 1e-9) {
      const [x0, y0] = table[i - 1];
      return x1 === x0 ? y1 : y0 + (y1 - y0) * (x - x0) / (x1 - x0);
    }
  }
  return table.at(-1)[1];
}

// A model may define materials that extend or replace a library entry.
export function resolveMaterial(model, id) {
  const custom = model.materials?.find(m => m.id === id);
  if (!custom) return MATERIALS[id];
  const base = custom.base ? MATERIALS[custom.base] : {};
  return { ...base, ...custom, name: custom.name ?? base.name };
}

function lookup(material, table, temperature, what) {
  const value = interpolate(material[table], temperature);
  if (value === undefined) {
    const range = material[table] ? `${material[table][0][0]} to ${material[table].at(-1)[0]} °C` : 'no data';
    throw new Error(`${what} of ${material.id} is not defined at ${temperature} °C (table covers ${range}). Add data for this temperature.`);
  }
  return value;
}

export const allowableStress = (material, t) => lookup(material, 'allowable', t, 'Allowable stress');
export const elasticModulus = (material, t) => lookup(material, 'modulus', t, 'Elastic modulus');
// Strain from the installation temperature to t, from the integrated table (not a mean coefficient).
export const thermalStrain = (material, t, install) =>
  lookup(material, 'thermalStrain', t, 'Thermal strain') - lookup(material, 'thermalStrain', install, 'Thermal strain');
