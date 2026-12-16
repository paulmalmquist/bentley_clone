# Dry axial fit-up fixture

Use this analysis to estimate the assembly travel and anchor reactions when pulling or positioning a straight fixture on a bench at ambient temperature. Each flexible member uses a constant, documented dry axial stiffness. The example uses synthetic supplier data for arithmetic verification.

## Inputs and results

- Place the members end to end on a single global X, Y or Z axis. At every node, lock both transverse translations and all three rotations. Lock the axial translation at one or more nodes to establish a datum. Prescribed axial movements go on locked nodes.
- Give every member a `flexibleAssembly` with its kind, manufacturer, part number, datasheet, revision, installed length in metres, axial stiffness in N/m and signed `axialTravelRange` in metres. The installed length must match the separation of the two nodes. Use `restraint: "unrestrained"` for each assembly. This field describes the assembly hardware. Nodal restraints describe the bench and guides.
- Apply axial nodal forces in newtons or prescribe axial support movements in metres. Use a dry ambient case with pressure, fluid density, gravity and temperature change all zero. When supplying an explicit installation or case temperature, use 20 °C. The model represents the fixture as installed and initially unloaded.
- Node displacement and support reaction follow the positive global axis. A reaction is the force the support exerts on the fixture. Member extension and force are positive when the member lengthens, regardless of the order of its end nodes. The force residual is the imbalance between all applied and support forces on the fixture.
- The travel interval is relative to installed length and includes both endpoints. For instance, `[0, 0.003]` permits zero through 3 mm extension and rejects compression. A computed travel outside a documented interval makes the case fail.

This calculation covers only the dry, guided fixture. A supplier's rate and travel limits apply to the part and conditions on its datasheet. Pressure thrust, tie-rod forces, bending, torsion and B31.3 stresses are outside this calculation.

## Reproduce the example

From the repository root, run either case or the independent checks.

```sh
node bin/pipework.js frame examples/dry-fit-up.json PULL
node bin/pipework.js frame examples/dry-fit-up.json PUSH
node --test test/dry-fit-up.test.js
```

In the example, A, B and C lie at X = 0, 0.2 and 0.5 m. J1 connects A to B with a stiffness of 20,000 N/m. H1 connects B to C with a stiffness of 10,000 N/m.

| Boundary conditions and applied load | Hand calculation | Expected result |
| --- | --- | --- |
| A fixed, +30 N at C (`PULL`) | Each member carries +30 N. J1 extends 30/20,000 m and H1 extends 30/10,000 m. | B moves +1.5 mm, C moves +4.5 mm, A reacts −30 N. |
| A fixed, −30 N at C (`PUSH`) | The force reverses, so each member shortens by the same magnitude it extended in `PULL`. | B moves −1.5 mm, C moves −4.5 mm, A reacts +30 N. |
| A prescribed +1 mm, C prescribed +4 mm, zero external load | Total extension is 3 mm. Dividing by the combined compliance of 1/20,000 + 1/10,000 m/N gives +20 N. | B moves +2 mm. A reacts −20 N and C reacts +20 N. |
| A and C fixed, +30 N applied at B | B moves 30/(20,000 + 10,000) m. J1 lengthens and H1 shortens. | B moves +1 mm. J1 carries +20 N, H1 carries −10 N. A reacts −20 N and C reacts −10 N. |

The last two rows are exercised by the tests using modified copies of the example. The tests also reverse member directions, reorient the fixture, move the axial datum and exercise the signed travel limits.
