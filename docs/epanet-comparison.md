# EPANET comparison on the cooling-water header

The supplied seven-node, six-pipe model was exported from `examples/cooling-water.json` and solved with the OpenWaterAnalytics EPANET 2.2.0 command line. The reference is upstream tag `v2.2`, commit `4d8d82ddc260fce216af9321fc3d9a4646ac6827`. The run completed without warnings. This checks the tree-network implementation and its unit conversions on one turbulent, steady, demand-driven water case. [Reference engine](https://github.com/OpenWaterAnalytics/EPANET/tree/4d8d82ddc260fce216af9321fc3d9a4646ac6827)

| Outlet | Inlet member | Flow in both engines (L/s) | Workbench head (m) | EPANET head (m) | Absolute difference (mm) |
|---|---|---:|---:|---:|---:|
| N05 | P04 | 1.500000 | 45.908949 | 45.909012 | 0.063 |
| N07 | P06 | 2.000000 | 45.882509 | 45.882595 | 0.086 |

The largest absolute head difference across all seven nodes was **0.00008635 m** (rounded upward), at N07. The six signed pipe flows matched to the reference report's six decimal places in L/s. The regression accepts an absolute error of 0.0002 m in head and 0.000001 L/s in flow for each location. This tolerance applies to this fixture. The separate analytical checks exercise zero flow, laminar flow, and the workbench's transition rule. [Analytical checks](hydraulic-method.md)

## Export conventions

- Every node and pipe receives a short EPANET alias in model order. The INP includes the original case-sensitive IDs in JSON-quoted ASCII comments.
- The exporter converts m³/s to L/s and bore and absolute roughness from m to mm. Each K value stays dimensionless. Node elevation and pipe length stay in m, and the pipe's original direction is preserved.
- The reservoir head is `source elevation + source gauge pressure / (density × 9.80665)`. Junctions receive prescribed withdrawals. The comparison uses piezometric head in m to keep specific-gravity and pressure-display conventions out of the comparison.
- The viscosity option is the model kinematic viscosity divided by EPANET's water reference of `1.1e−5 ft²/s × 0.3048²`. EPANET 2.2 interprets an option ≤ 0.001 as an absolute viscosity, so the exporter emits the SI kinematic value in that range. The file also carries specific gravity relative to 1,000 kg/m³. [Reference implementation](https://github.com/OpenWaterAnalytics/EPANET/blob/4d8d82ddc260fce216af9321fc3d9a4646ac6827/src/input1.c)
- The exporter accepts the workbench's hydraulic tree models. A nonzero withdrawal directly on its fixed-pressure source cannot be represented as an EPANET reservoir demand and triggers an export error. Pressure-driven supply, loops, and extended-period operation are outside this comparison. Transition-flow correlations differ between engines.

## Reproduce

Run the saved reference and input-format tests from the project root with Node 20 or later.

```sh
node --test test/epanet.test.js
```

To regenerate the reference output, download or build the version pinned above, set `EPANET_BIN` to the path of its executable, and rerun the test. It exports the current example to a temporary directory, executes EPANET, parses all reported heads and flows, and checks them against the recorded values. The workbench runs without EPANET installed. [Upstream build instructions](https://github.com/OpenWaterAnalytics/EPANET/blob/4d8d82ddc260fce216af9321fc3d9a4646ac6827/BUILDING.md)

```sh
EPANET_BIN=/path/to/runepanet node --test test/epanet.test.js
```

To inspect the raw report with an installed engine, the standard module and runner also work directly.

```sh
node --input-type=module -e 'import fs from "node:fs"; import {makeEpanetInput} from "./core/epanet.js"; fs.writeFileSync("cooling-water.inp", makeEpanetInput(JSON.parse(fs.readFileSync("examples/cooling-water.json"))));'
runepanet cooling-water.inp cooling-water.rpt
```
