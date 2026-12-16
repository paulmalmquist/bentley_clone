# ASME B31.3 checks: input, method and evidence

Pipework 0.2 adds the four capabilities that an AutoPIPE replacement needs before it can screen a line against plain ASME B31.3. These are temperature-dependent materials, bends and branch fittings with flexibility and stress intensification, nonlinear supports, and code stress checks with load combinations. This page states what each one computes, what to enter, and what has been verified. Open **LOX feed line · B31.3** in the model library, or run `node bin/pipework.js codecheck examples/lox-feed.json`, for a worked example.

**Status: engineering screening.** The equations are implemented as written and checked against hand calculations. The library allowables only cover −254 °C to 38 °C (see [Materials](#materials)). Design acceptance still needs the governing edition, Table A-1 values for any hot service, and comparison with the team's AutoPIPE runs on real lines.

## Model input

All new fields are optional and the schema stays at version 1, so existing models solve unchanged.

```jsonc
{
  "design": {
    "code": "B31.3",
    "installTemperature": 21,          // °C, stress-free state; case temperatures are absolute
    "sustainedIndices": true,          // 320.2 indices I = 0.75·i ≥ 1 (default); false uses full i
    "liberalAllowable": false,         // S_A = f[1.25(Sc + Sh) − SL] where a sustained case is named
    "fm": 1.0,                         // 1.2 permitted for qualifying ferrous materials
    "pressureElongation": false,       // add (σL − ν·σH)/E axial strain from pressure
    "pressureStiffening": false,       // Appendix D Note 5 reduction of bend k and i
    "checks": [
      { "id": "SUS-1", "type": "sustained", "case": "SUS", "temperature": -183 },
      { "id": "EXP-1", "type": "expansion", "cases": ["OPE", "SUS"], "cycles": 10000, "sustained": "SUS" },
      { "id": "OCC-1", "type": "occasional", "sustained": "SUS", "occasional": "SURGE" },
      { "id": "PRS-1", "type": "pressure", "case": "OPE" }
    ]
  },
  "sections": [{ "...": "...", "material": "A312-TP304L", "corrosionAllowance": 0, "millTolerance": 0.125,
                 "jointFactor": 1.0, "weldStrengthFactor": 1.0 }],
  "nodes": [
    { "id": "B1", "...": "...", "bend": { "radius": 0.0762, "segments": 6, "flangedEnds": 0 } },
    { "id": "T",  "...": "...", "fitting": { "type": "weldingTee" } },
    { "id": "S1", "...": "...", "supports": [{ "direction": [0, 0, 1], "oneWay": true, "friction": 0.3, "gap": 0 }] }
  ],
  "cases": [{ "id": "OPE", "temperature": -183, "deltaTemperature": -204, "...": "..." }]
}
```

- A case `temperature` is the metal temperature. When it is given, `deltaTemperature` must equal `temperature − installTemperature`. The editor keeps the two in step.
- The `temperature` on a sustained, occasional or pressure check sets which temperature's allowable S_h is used. By default it is the case temperature.
- Check types: `sustained` (one case), `expansion` (a range between two cases, with the equivalent full cycles N), `occasional` (a sustained case plus a case holding only the occasional loads), and `pressure` (wall thickness for one case's P and T).

## Materials

`core/materials.js` holds A312 TP304/304L/316/316L, A269 TP316L tubing, A106 Grade B, and B241 6061-T6 (seamless and welded). Each has an elastic modulus table, an integrated thermal strain table and a basic allowable S.

| Property | Source | Range |
|---|---|---|
| Thermal strain, stainless and aluminium, below 20 °C | NIST cryogenic polynomial fits (304 SS, 6061-T6), integrated from 21 °C | −269 to 20 °C |
| Thermal strain above 20 °C, and for carbon steel | Typical mean coefficients from 21 °C | to 427 °C (204 °C aluminium) |
| Elastic modulus | Typical values for each material group | −269/−198 to 427 °C |
| Allowable S | min(ST/3, 2·SY/3) using ASTM specified minimums, the B31.3 302.3.2 room-temperature basis | material minimum temperature to 38 °C |

Integrated strain matters at cryogenic temperatures. From 21 °C to −183 °C, 304L contracts 0.272%. α·ΔT with the room-temperature coefficient gives about 0.33%, roughly 20% too much movement and expansion stress. For hot service, add Table A-1 values through a custom material:

```json
"materials": [{ "id": "TP316L-HOT", "base": "A312-TP316L",
  "allowable": [[-254, 115.1e6], [38, 115.1e6], [93, 115.1e6], [149, 112e6]] }]
```

The allowables above 38 °C in this snippet only show the format. Use the values from your edition of Table A-1. The check refuses to extrapolate outside a table. A case colder than a material's listed minimum temperature produces a 323.2.2 impact-testing advisory.

## Bends, tees and joints

A node with `bend` is the intersection point of two straight legs. The analysis model replaces it with:

- tangent points at R·tan(θ/2) along each leg;
- an arc of straight segments, 15° each by default;
- bending rigidity EI/k on the arc segments;
- weights scaled so the arc carries its true mass.

The corner becomes a virtual node that reports the arc midpoint, and any load placed on it acts at the midpoint.

| Component | h | k | i_o | i_i |
|---|---|---|---|---|
| Welding elbow / pipe bend | T̄R₁/r₂² | 1.65/h | 0.75/h^⅔ | 0.9/h^⅔ |
| Welding tee (B16.9) | 3.1T̄/r₂ | 1 | 0.9/h^⅔ | ¾i_o + ¼ |
| Reinforced fabricated tee | (T̄ + T_r/2)^2.5/(T̄^1.5 r₂) | 1 | 0.9/h^⅔ | ¾i_o + ¼ |
| Unreinforced fabricated tee | T̄/r₂ | 1 | 0.9/h^⅔ | ¾i_o + ¼ |
| Welded-on branch fitting (weldolet) | 3.3T̄/r₂ | 1 | 0.9/h^⅔ | 0.9/h^⅔ |
| Butt weld / weld-neck / slip-on / socket weld / threaded | — | 1 | 1.0 (mismatch → up to 1.9) / 1.0 / 1.2 / 2.1 / 2.3 | same |
| Concentric reducer | — | 1 | 0.5 + 0.01α(D₂/t₂)^½ ≤ 2.0 | same |

- Every factor is at least 1.0. Flanged bend ends apply c₁ = h^⅙ for one end or h^⅓ for both.
- A tee needs three members, two of them collinear. The in-plane axis is the normal to the run–branch plane.
- A reduced-outlet branch uses Z_e = π r₂b² T_s, with T_s = min(T_h, i_i·T_b).
- Bend SIFs also apply to the straight pipe at each tangent point, which is conservative.
- These are the **Appendix D** expressions (2016 and earlier editions). Later editions point to ASME B31J. Appendix D is generally close to B31J, or conservative, for elbows and welding tees. Confirm the basis with the responsible engineer.

## Supports

A directional support sits on a node with no fixed restraints. It acts along a unit `direction`, with `stiffness` defaulting to 1e12 N/m (rigid).

| Option | Behaviour |
|---|---|
| `oneWay: true` | Pushes only along `direction`. A rest with direction +Z carries weight but lifts off instead of holding the pipe down. |
| `gap` | No force until the node has moved `gap` from its installed position. Bilateral stops act in both senses. |
| `friction` μ | While in contact: sticks with a stiff tangential spring, or slides at μ·\|N\| against the slip. |

- Contact states are iterated on the linear solver until no state, slip direction or normal force changes. This usually takes 1–25 iterations.
- If the iteration does not settle, the case reports an advisory. It also flags any support left sticking above μ·N after repeated stick/slip reversals.
- Friction is path-independent, measured from the installed position, the same simplification common pipe-stress programs make.
- With nonlinear supports superposition no longer holds, so the code checks work from differences of solved states:
  - **Expansion range** is the difference between the two named cases (for example OPE − SUS), at every member-end station.
  - **Occasional** stress uses the (sustained + occasional) state solved together, minus the sustained state.

## Code equations

Stations are both ends of every member (every segment end on bends) plus the interior peak of straight members. Moments are resolved into in-plane M_i, out-of-plane M_o and torsion M_t using the fitting's plane, or into resultant bending for straight pipe.

| Check | Equation | Section properties | Allowable |
|---|---|---|---|
| Sustained (320.2) | S_L = √((\|I_a·F_a/A_p + P·d²/(D²−d²)\| + S_b)² + (2S_t)²), S_b = √((I_i M_i)² + (I_o M_o)²)/Z, S_t = I_t M_t/(2Z) | Nominal wall less corrosion allowance | S_h at the check temperature |
| Expansion (319.4.4) | S_E = √((\|ΔF_a/A_p\| + S_b)² + (2S_t)²) with full i_i, i_o on the moment range | Nominal | S_A = f(1.25S_c + 0.25S_h), f = 6N^−0.2 ≤ f_m, ≥ 0.15; S_c at the colder and S_h at the hotter of the two cases |
| Occasional (302.3.6) | S_L(sustained) + S(occasional increment, no pressure term) | As sustained | 1.33·S_h |
| Pressure (304.1.2) | t = PD/(2(SEW + PY)), Y = 0.4; required t + c ≤ T(1 − mill tolerance) | — | Fails if t ≥ D/6, which needs 304.1.2(b) |

## Verification

`test/tier1.test.js` computes every expected value independently of `core/b313.js`.

| What | Benchmark | Agreement |
|---|---|---|
| 90° bend with legs, in-plane tip load | Castigliano closed form with EI/k on the arc plus axial strain | 0.17% at 6 segments, 0.01% at 24 |
| Bend geometry | Total weight = ρgA(legs + Rθ); arc nodes on radius R | 1e-9 |
| Appendix D factors | Elbow, welding, reinforced and unreinforced tee, flanged and pressure-stiffened bend, butt-weld mismatch, reducer, socket weld | Exact |
| Cryogenic strain | NIST integrated contraction 293→77 K and 293→4 K for 304 SS and 6061-T6 | Within 1–2% |
| One-way rest | Propped-cantilever reaction 3wL/8; lift-off leaves zero force and the free cantilever solution | 1e-6 |
| Gapped stop | Open below the gap; above it, travel equals the gap and the stop carries P − k_beam·g | 1e-6 / 1e-4 |
| Friction | Thermal growth slides with friction force μN at the rest and at the anchor; free growth less μNL/EA | 1e-6 |
| Sustained / expansion / occasional / pressure | The four B31.3 equations written out by hand on cantilever, L-bend and tee models; f, f_m = 1.2 and liberal S_A | 1e-9 |
| Tee branch | i_i, Z_e for a reduced outlet; out-of-plane moment for a load normal to the tee plane | 1e-9 |
| Whole-model sanity | LOX example: equilibrium in every case, contact iteration settles, first rest lifts off as the cold vertical leg contracts | Pass |

## Not yet covered

- Nozzle checks, flange leakage, expansion joints and flex hoses.
- Dynamic analysis: modal, harmonic and water-hammer time history.
- Wind and seismic load generation; apply these as occasional nodal-load cases for now.
- Hot-service allowables in the library; supply them as above.
- B31J SIFs.
- Elastic follow-up and creep.
- Hydrotest cases with water weight, apart from defining one as an ordinary case.
