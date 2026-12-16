// Flexibility factors k and stress intensification factors ii (in-plane) and io (out-of-plane),
// from the closed-form expressions of ASME B31.3 Appendix D (2016 and earlier editions).
// Editions from 2018 onward permit, and later require, ASME B31J. Appendix D values are generally
// close to or above B31J for bends and welding tees; confirm with the responsible engineer which
// basis applies before using a result for acceptance.
//
// Symbols follow Appendix D: T̄ nominal wall of the fitting (or run pipe for tees), r2 mean radius
// of the matching pipe, R1 bend radius, h flexibility characteristic.

export const FITTING_TYPES = ['weldingTee', 'reinforcedTee', 'unreinforcedTee', 'weldolet', 'buttWeld',
  'socketWeld', 'slipOnFlange', 'weldNeckFlange', 'threaded', 'reducer'];

const atLeastOne = v => Math.max(1, v);

// Note 5: internal pressure reduces k and i for large thin bends.
function pressureCorrection(pressure, E, r2, T, R1) {
  if (!(pressure > 0)) return { k: 1, i: 1 };
  const p = pressure / E;
  return {
    k: 1 + 6 * p * (r2 / T) ** (7 / 3) * (R1 / r2) ** (1 / 3),
    i: 1 + 3.25 * p * (r2 / T) ** (5 / 2) * (R1 / r2) ** (2 / 3),
  };
}

export function bendFactors({ outerDiameter, thickness, radius, flangedEnds = 0, pressure = 0, modulus, stiffening = false }) {
  const T = thickness;
  const r2 = (outerDiameter - T) / 2;
  const h = T * radius / r2 ** 2;
  // Note 6: a flange on one or both ends stiffens the bend.
  const c1 = [1, h ** (1 / 6), h ** (1 / 3)][flangedEnds];
  const correction = stiffening ? pressureCorrection(pressure, modulus, r2, T, radius) : { k: 1, i: 1 };
  const k = atLeastOne(1.65 / h * c1 / correction.k);
  const ii = atLeastOne(0.9 / h ** (2 / 3) * c1 / correction.i);
  const io = atLeastOne(0.75 / h ** (2 / 3) * c1 / correction.i);
  return { h, k, ii, io, r2 };
}

// Tee-type branch connections, evaluated with the run (header) pipe dimensions.
export function teeFactors(type, { outerDiameter, thickness, padThickness = 0 }) {
  const T = thickness;
  const r2 = (outerDiameter - T) / 2;
  let h;
  if (type === 'weldingTee') h = 3.1 * T / r2;
  else if (type === 'reinforcedTee') {
    h = padThickness > 1.5 * T ? 4.05 * T / r2 : (T + padThickness / 2) ** 2.5 / (T ** 1.5 * r2);
  } else if (type === 'unreinforcedTee') h = T / r2;
  else if (type === 'weldolet') h = 3.3 * T / r2;
  else throw new Error(`Unknown tee type ${type}.`);
  const io = atLeastOne(0.9 / h ** (2 / 3));
  const ii = type === 'weldolet' ? io : atLeastOne(0.75 * io + 0.25);
  return { h, k: 1, ii, io, r2 };
}

// Joints and fittings that intensify stress equally in both planes.
export function pointFactors(fitting, { thickness, outerDiameter, smallerOuterDiameter, smallerThickness }) {
  const T = thickness;
  let i;
  switch (fitting.type) {
    case 'buttWeld': {
      // 1.0 within the Appendix D mismatch limits, otherwise 0.9 + 2.7(δ/T) up to 1.9.
      const delta = fitting.mismatch ?? 0;
      const thick = T >= 0.00602;
      const within = thick ? delta <= 0.0015875 && delta / T <= 0.13 : delta <= 0.00127 && delta / T <= 0.33;
      i = within ? 1 : Math.min(1.9, 0.9 + 2.7 * delta / T);
      break;
    }
    case 'socketWeld': i = 2.1; break;
    case 'slipOnFlange': i = 1.2; break;
    case 'weldNeckFlange': i = 1.0; break;
    case 'threaded': i = 2.3; break;
    case 'reducer': {
      const D2 = smallerOuterDiameter ?? outerDiameter, t2 = smallerThickness ?? T;
      i = Math.min(2.0, 0.5 + 0.01 * fitting.coneAngle * Math.sqrt(D2 / t2));
      break;
    }
    default: throw new Error(`Unknown fitting type ${fitting.type}.`);
  }
  i = atLeastOne(i);
  return { k: 1, ii: i, io: i };
}

// B31.3 (2018+) 320.2 sustained stress indices when no more applicable data exist.
export function sustainedIndices({ ii, io }) {
  return { Ii: Math.max(1, 0.75 * ii), Io: Math.max(1, 0.75 * io), It: 1, Ia: 1 };
}
