# Pipework

Pipework is a local engineering workbench for answering three questions about a piping layout: **how does the line move and load its supports, does it pass ASME B31.3, and what water pressure is available at each outlet?** The analyses share geometry and use separate physical models. Start with the synthetic cooling-water header, change a support or a load, then inspect the result at the affected node.

**[Download the offline workbench](pipework.html?raw=true)** and open the saved HTML file in a current desktop browser. The application, examples and solvers are included. For the source version, use Node.js 20 or newer:

```sh
git clone https://github.com/paulmalmquist/bentley_clone.git
cd bentley_clone
npm start
```

Open **http://127.0.0.1:8080**. No package installation is needed to run the server, command line, or standard tests. The server binds to the local machine. The editor stores the current model in the browser; export JSON for a durable copy or to move it to another machine.

## Try the examples

| Open in Model library | Try | Expected observation |
|---|---|---|
| Cooling water header | Switch between dry weight, filled weight and warm operation. Pick the peak bending metric, then open Hydraulics and inspect the two branches. | Signed reaction and nominal stress results change with the structural case. The separate hydraulic model distributes 3.5 L/s into 1.5 and 2.0 L/s branches. |
| Cantilever benchmark | Select the free end B, then the fixed anchor A. | A 1 kN downward tip load produces −7.898355 mm of Z movement at B, +1 kN of Z reaction and −2 kN·m about Y at A. |
| Settling water-line anchor | Switch from Level anchors to Right anchor settles 5 mm. Select the spring-supported middle node B. | The vertical spring reaction rises from +117.09 N to +953.97 N. |
| LOX feed line · B31.3 | Open Code check. Select the operating case, then node S1 in Structural. | All four B31.3 checks pass. Expansion governs at elbow B1 (ratio 0.34). At −183 °C the vertical leg contracts and lifts the pipe off rest S1. |
| Flexible assembly intake | Open the supplier records and test the sample measurements. | The bellows has a complete supplier record. The hose is missing four fields. The lateral bench window differs from the documented rate by 600 N/m, outside the entered 150 N/m tolerance. |
| Dry axial fit-up fixture | Open Structural and switch between PULL and PUSH. Inspect node C and either assembly. | A 30 N pull moves C by +4.5 mm. The 30 N push reverses the travel and anchor reaction. |

In **Edit model**, change coordinates, sections, material, supports, load cases, nodal loads and hydraulic boundaries. The [model view](docs/viewport.md) links nodes and members to the results table. Switch on **Deformed** to see a magnified displacement overlay. **Export report** produces a local HTML calculation record with signed results, assumptions and a full-precision input/output snapshot. **Export EPANET** writes a steady-state hydraulic INP file.

## Engineering scope

| Structural | B31.3 code check | Hydraulic |
|---|---|---|
| 3D linear-elastic circular beams, six degrees of freedom per node; bends as arcs with Appendix D flexibility | Sustained (320.2 indices), displacement stress range with f = 6N^−0.2, occasional at 1.33S_h, pressure design thickness (304.1.2) | Single-source trees with steady, prescribed withdrawals of an incompressible liquid |
| Fixed restraints, linear springs, directional supports (one-way, gaps, Coulomb friction), prescribed anchor movements, gravity, contents, point loads, thermal strain from integrated material curves, optional pressure elongation | SIFs for elbows, welding, reinforced and unreinforced tees, weldolets, butt and socket welds, flanges, threads and reducers; reduced-outlet Z_e | Darcy–Weisbach losses, roughness, local K losses, elevation and one specified source gauge pressure |
| Displacements, reactions, support contact state, member end actions, peak span bending, axial, torsional, hoop and longitudinal pressure stress | Every station with i_i, i_o, M_i, M_o, M_t, stress, allowable and ratio; governing location per check | Signed flow and speed, Reynolds number, friction factor, head loss, node pressure and hydraulic head |

The workbench accepts up to 100 user nodes (bends add analysis nodes). Nozzle and flange checks, pressurized flexible assemblies, dynamic and transient analysis, B31J SIFs and hot-service allowables in the material library remain open. A hydraulic loop or pump curve requires a different solver. **This release is for engineering screening. Design acceptance requires the governing code edition, Table A-1 allowables for hot service, and a comparison with the team's reference runs.** See [B31.3 method and verification](docs/b31-3-method.md).

## Flexible assemblies and expansion cycle records

The [supplier and bench workflow](docs/flexible-assemblies.md) records bellows and hoses and compares supplier rates with independently measured displacement–load pairs. For a straight, empty, guided fixture, the [dry axial fit-up solver](docs/dry-fit-up.md) computes signed assembly force and extension and fixture reactions from the documented axial rates. Other installed assembly configurations produce a supplier record with the reason the case could not be solved. The [cycle register](docs/cycle-register.md) reconciles observations with configured expansion ranges and retains the source of each observation.

```sh
node bin/pipework.js frame examples/dry-fit-up.json PULL
node bin/pipework.js compare examples/dry-fit-up.json verification/dry-fit-up-reference.json
node bin/pipework.js assemblies examples/flex-intake.json
node bin/pipework.js bench examples/flex-intake.json examples/flex-intake-bench.json
node bin/pipework.js cycles examples/flex-intake.json verification/flex-intake-cycles.json
```

The bench example intentionally returns exit status 2 for the lateral mismatch.

## Research and evidence

- [AutoPIPE requirements and feature gaps](docs/requirements.md)
- [Open-source alternatives and reuse decision](docs/open-source.md) — Datum Pipe, Pipe Stress Infinity, SWBPIPE, EPANET
- [Structural method and sign conventions](docs/structural-method.md) · [Hydraulic method and boundaries](docs/hydraulic-method.md)
- [ASME B31.3 checks: input, method and verification](docs/b31-3-method.md)
- [Red-team review, findings and roadmap](docs/red-team-review.md)
- [Independent beam and frame benchmarks](docs/structural-benchmarks.md) · [Pipe Stress Infinity comparison](docs/psi-comparison.md) · [EPANET comparison](docs/epanet-comparison.md)

## Batch use and verification

```sh
npm test
node bin/pipework.js frame examples/cantilever.json TIP
node bin/pipework.js batch examples/support-movement.json
node bin/pipework.js hydraulics examples/cooling-water.json
node bin/pipework.js report examples/cooling-water.json OPERATING > report.html
node bin/pipework.js epanet examples/cooling-water.json > cooling-water.inp
node bin/pipework.js compare examples/cantilever.json verification/cantilever-reference.json
node bin/pipework.js codecheck examples/lox-feed.json      # exit status 3 if any check fails
```

The comparison command accepts independently prepared reference numbers, reports the actual error and tolerance for each row, and exits with status 2 on a numerical mismatch. [Reference-file format and units](docs/reference-comparison.md). Running `EPANET_BIN=/path/to/runepanet npm test` adds the live upstream EPANET check to the normal regression suite. The PSI comparison, the independent numpy frame oracle used by `test/differential.test.js`, and optional Playwright browser tests are in [verification](verification).

To rebuild the offline distribution after changing the UI or the solver, run `npm ci` followed by `npm run portable`. Check that it matches the current source with `node bin/portable.js --check`.

## Project layout

`core/` holds the shared model, solvers, comparisons and exports. `ui/` is the local browser interface. `examples/` contains the example models and bench measurements. `test/` contains the Node regression suite. The application uses independent implementations and original synthetic models. Bentley AutoPIPE is the commercial reference for the requirements research.
