# Pipework

Pipework is a local engineering workbench for answering two questions about a piping layout: **how does the line move and load its supports, and what water pressure is available at each outlet?** The two analyses share geometry and use separate physical models. Start with the synthetic cooling-water header, change a support or a load, then inspect the result at the affected node.

**[Download the offline workbench](https://github.com/paulmalmquist/bentley_clone/raw/refs/heads/main/pipework.html)** and open the saved HTML file in a current desktop browser. The application, examples and solvers are included. For the source version, use Node.js 20 or newer:

```sh
git clone https://github.com/paulmalmquist/bentley_clone.git
cd bentley_clone
npm start
```

Open **http://127.0.0.1:8080**. No package installation is needed to run the server, command line, or standard tests. The server binds to the local machine. The editor stores the current model in the browser; export JSON for a durable copy or to move it to another machine.

## Try these three cases

| Open in Model library | Try | Expected observation |
|---|---|---|
| Cooling water header | Switch between dry weight, filled weight and warm operation. Pick the peak bending metric, then open Hydraulics and inspect the two branches. | Signed reaction and nominal stress results change with the structural case. The separate hydraulic model distributes 3.5 L/s into 1.5 and 2.0 L/s branches. |
| Cantilever benchmark | Select the free end B, then the fixed anchor A. | A 1 kN downward tip load produces −7.898355 mm of Z movement at B, +1 kN of Z reaction and −2 kN·m about Y at A. |
| Settling water-line anchor | Switch from Level anchors to Right anchor settles 5 mm. Select the spring-supported middle node B. | The vertical spring reaction rises from +117.09 N to +953.97 N. |

In **Edit model**, change coordinates, sections, material, supports, load cases, nodal loads and hydraulic boundaries. The [model view](docs/viewport.md) links nodes and members to the results table. Switch on **Deformed** to see a magnified displacement overlay. **Export report** produces a local HTML calculation record with signed results, assumptions and a full-precision input/output snapshot. **Export EPANET** writes a steady-state hydraulic INP file.

## Engineering scope

| Structural | Hydraulic |
|---|---|
| 3D linear-elastic straight circular beams, rigid junctions and six degrees of freedom per node | Single-source trees with steady, prescribed withdrawals of an incompressible liquid |
| Ideal fixed restraints, bilateral linear springs, prescribed anchor movements, gravity, fluid mass, point forces and couples, uniform thermal strain | Darcy–Weisbach losses, roughness, local K losses, elevation and one specified source gauge pressure |
| Global displacements and rotations, reaction forces/moments, local member end actions, peak span bending, axial stress and torsional shear | Signed flow and speed along each member, Reynolds number, friction factor, head loss, node pressure and hydraulic head |
| Uniform differential pressure enters the nominal hoop-stress estimate only | Results are independent of the structural load-case pressure |

The workbench accepts up to 100 nodes. Real elbow flexibility, fitting stress-intensification factors, nonlinear contacts, piping-code allowables, pressure thrust and transients require additional models. A hydraulic loop or pump curve also requires a different solver. **This release is for preliminary analysis and comparison. Qualification for a design decision requires the team's reference case and governing code edition.**

## Research and evidence

- [AutoPIPE requirements and feature gaps](docs/requirements.md)
- [Open-source alternatives and reuse decision](docs/open-source.md) — Datum Pipe, Pipe Stress Infinity, SWBPIPE, EPANET
- [Structural method and sign conventions](docs/structural-method.md) · [Hydraulic method and boundaries](docs/hydraulic-method.md)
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
```

The comparison command accepts independently prepared reference numbers, reports the actual error and tolerance for each row, and exits with status 2 on a numerical mismatch. [Reference-file format and units](docs/reference-comparison.md). Running `EPANET_BIN=/path/to/runepanet npm test` adds the live upstream EPANET check to the normal regression suite. The PSI comparison, the independent numpy frame oracle used by `test/differential.test.js`, and optional Playwright browser tests are in [verification](verification).

To rebuild the offline distribution after changing the UI or the solver, run `npm ci` followed by `npm run portable`. Check that it matches the current source with `node bin/portable.js --check`.

## Project layout

`core/` holds the shared model, solvers, comparisons and exports. `ui/` is the local browser interface. `examples/` contains the three model files. `test/` contains the Node regression suite. The application uses independent implementations and original synthetic models. Bentley AutoPIPE is the commercial reference for the requirements research.
