# Red-team review of Pipework 0.1

Reviewed commit `535431f` ("Build Pipework piping analysis workbench…"), the first and only build commit. The aim was to find where a fluids engineer could get a wrong answer, or a right number that means the wrong thing, compared with the AutoPIPE and OpenFlows workflows the project targets.

## Verdict

**The arithmetic is sound. The tool cannot yet answer the question AutoPIPE is bought for: does this line pass code?** The solver core is careful, well validated and honest about its scope. The gap to a usable AutoPIPE alternative is physics and code-compliance coverage, not bugs.

| Area | Finding | Severity |
|---|---|---|
| Frame solver | Agrees with an independent numpy solver to ~1e-12 on 600 random 3D frames with loops, springs, settlements, thermal and gravity. Invariant under translation to plant coordinates, member reversal, reordering and rigid rotation. Satisfies superposition and Maxwell–Betti reciprocity. | No defect found |
| Silent nonsense | A 200 kN tip load gave a 1.58 m deflection and 1.19 rad rotation on a 2 m pipe and 11,848 MPa bending stress, with no warning. | **High** — fixed in this pass |
| Bilateral supports | Every vertical restraint is two-way. A resting shoe that would lift off is reported as a hold-down load and redistributes load to the wrong places. | **High** — now flagged; real fix needs nonlinear one-way supports |
| Elbows and tees | Bends are rigid corners. For a 4" Sch 40 long-radius elbow, B31.3 gives flexibility factor k = 5.3 and in-plane SIF i = 1.95. Thermal loads are over-stiff and elbow stress is under-reported by roughly half. | **Critical** for any code use |
| Pressure | Only hoop stress was reported. Longitudinal pressure stress, the main sustained-stress term, was missing. Pressure thrust and Bourdon effect are absent. | **High** — longitudinal stress added |
| Code compliance | No load combinations, no sustained/expansion/occasional categories, no stress range, no allowables, no pass/fail. | **Critical** — the main AutoPIPE deliverable |
| Hydraulics | Single-source tree only. No loops, pumps, valves, tanks or extended-period simulation. Swamee–Jain differs from Colebrook–White by up to 3.1%. One roughness value applies to the whole network. | **High** against WaterGEMS-style use |
| Scale | Limited to 100 nodes with a dense solver; 100 nodes solve in ~45 ms. Production AutoPIPE models have thousands of points. | Medium |
| Units | SI only. US piping teams work in in, psi and °F. | Medium |
| Structure–flow link | The structural case pressure is typed manually and ignores the solved hydraulic pressure. | Medium |
| Process | There was no CI, so the committed `pipework.html` bundle can drift from source unless someone runs `portable --check`. A workflow is added in this pass. | Low |
| Security | Report and UI escape all text (no `innerHTML`). Local server allow-lists paths and binds to 127.0.0.1. | No defect found |

## How it was tested

1. **Differential oracle** (`verification/frame_oracle.py`, `test/differential.test.js`). This is a separate numpy implementation of the 3D frame method. It uses a different local-axis rule, explicit transformation matrices, a general LU solve and brute-force sampling of the bending peak at 4,001 stations. It runs on 300 seeded random frames with 4–15 nodes, mixed sections, partial restraints, translational and rotational springs, closed loops, gravity with contents, nodal forces and couples, thermal change, and anchor translation and rotation. Displacements, rotations and reactions agree within 1e-8 relative. The peak bending moment is never below the sampled maximum.
2. **Metamorphic tests** (`test/metamorphic.test.js`). These check properties that hold for any correct linear solver, so they need no reference numbers: offset to (1e5, −2e5, 350) m, reversed members and shuffled lists, rotation of the whole problem about a skew axis, superposition of sustained and expansion cases, Maxwell–Betti reciprocity, and global equilibrium on 150 random frames.
3. **Hydraulic fuzz** (`test/redteam.test.js`). This checks continuity at every node and the energy balance on every pipe for 200 random trees with 3–32 nodes, mixed bores, elevations and K values. A separate test bounds Swamee–Jain against iterated Colebrook–White.
4. **Browser check**. The offline `pipework.html` loads with no console errors. An overloaded model restored from browser storage shows the new structural advisory.

## Changes made in this pass

- **Structural advisories** (`core/frame.js` → `warnings`). These flag rotation above 0.05 rad or movement above 2% of the longest member. They also flag any non-anchor vertical restraint that pulls the pipe down under downward gravity. They appear in the UI advisory panel and in the HTML report. The bundled examples produce none.
- **Longitudinal pressure stress** P·d²/(D²−d²) for each member. It appears in the inspector and the report. It is reported only and does not enter reactions, the same as hoop stress.
- Advisory panel renamed from `hydraulic-warnings` to `analysis-advisories`, since it now serves both modes.
- **+13 tests** (76 → 89) across three new files, plus the reusable seeded generator `test/fuzz-model.js`.

## Recommended next steps, in order

**Update (Pipework 0.2):** steps 1–3 are implemented, along with pressure elongation from step 5. See [B31.3 method and verification](b31-3-method.md). The remaining Tier 1 caveats: allowables in the library above 38 °C, B31J SIFs, and comparison against the team's AutoPIPE runs.


1. **Code-compliance layer (B31.3 first, then B31.1).** Add load-case combinations (sustained = W+P, expansion range = T1−T0 with displacements, occasional). Compute S_L = PD/4t + i·M/Z, the expansion range S_E = √(S_b² + 4S_t²) with SIFs, and allowables S_h, S_c and S_A = f(1.25S_c + 0.25S_h). Report pass/fail ratios. This is what turns a frame solver into a pipe-stress tool. Verify against code-committee sample problems and the team's own AutoPIPE runs.
2. **Bend and tee elements.** Add curved-pipe elements, or straight elements with flexibility factors, for elbows. Use the h-based k and i from B31.3 Appendix D, with pressure stiffening, and add tee SIFs. Benchmark with a single L-bend thermal case against hand calculation and PSI.
3. **Nonlinear supports.** Add one-way (+Z) rests, gaps and Coulomb friction using an active-set iteration on the existing linear solver. The new hold-down warning already identifies where this matters. Add spring-hanger sizing (variable and constant) after that.
4. **Hydraulic network solver.** Replace the tree walk with a Global Gradient Algorithm, EPANET's method, to support loops, multiple reservoirs, pumps with curves, PRVs, check valves and tanks. Offer Colebrook–White as an option. Keep the existing EPANET export as the regression oracle and set `EPANET_BIN` in CI.
5. **Couple the analyses.** Optionally drive each member's structural pressure from the solved hydraulic gauge pressure. Add pressure thrust at unrestrained ends.
6. **Scale and units.** Use a sparse banded or skyline Cholesky for thousands of nodes. Add a unit layer (SI / US customary) at input and output only. Keep the core in SI.
7. **CI** (added: `.github/workflows/ci.yml`). Runs `npm test`, `node bin/portable.js --check` and the numpy differential test on every push.

## Reproduce

```sh
npm test                                   # 89 tests; the differential test needs python3 + numpy
python3 -I verification/frame_oracle.py < jobs.json   # standalone oracle
```
