# Steady facility-water hydraulics

Use this calculation to estimate pressures and line losses in a full, single-phase incompressible water network with known withdrawals, such as a utility header feeding two branches. The model uses one fixed-pressure source and a connected tree. Loops, pumps, multiple supplies, compressibility, transients, cavitation, and pressure-driven demand require other models. Hydraulic pressures and structural cases are independent inputs.

## Inputs and units

| Field | Interpretation |
|---|---|
| Node coordinates | Centerline coordinates in m. Global z points up. |
| Pipe geometry | Straight length from the node coordinates. Inside diameter equals outside diameter minus twice the wall thickness, all in m. |
| `sourceNode`, `sourcePressure` | Supply node ID and gauge pressure in Pa. |
| `density`, `dynamicViscosity` | One fluid throughout, with constant density in kg/m³ and dynamic viscosity in Pa·s. |
| `roughness` | Uniform absolute internal surface roughness in m. |
| `demands` | One `{node, flow}` entry per withdrawal, with flow in m³/s. An omitted node has zero demand. A withdrawal at the source contributes to measured supply flow. |
| `minorLosses` | One `{member, k}` per pipe that has a lumped fitting loss. Add together the dimensionless K coefficients on that pipe before entry. An empty array applies zero minor loss. |

The shared geometry can have arbitrary member direction. Gravity uses 9.80665 m/s². Node head is piezometric head, equal to elevation plus gauge pressure divided by fluid specific weight. At junctions, pipes share a common nodal head. Changes in kinetic energy at individual reducers or tees are not resolved. Assign a known local-loss coefficient to the member whose velocity the coefficient uses.

## Calculation

1. Traverse outward from the source to record each node's parent. Reject loops and disconnected components. Accumulate withdrawals from the leaves back to the source. A pipe carries the total withdrawal in its downstream subtree.
2. Use the bore area to obtain velocity. Reynolds number is density times speed times bore divided by dynamic viscosity. The Darcy friction factor is 64/Re up to Re = 2,000. At Re ≥ 4,000, use the Swamee–Jain approximation. For intermediate flow, interpolate linearly between the factors at those endpoints and flag that pipe in the result. The transition estimate depends on this chosen interpolation.
3. Compute irreversible head loss in m as `h = (f L/D + K) v²/(2g)`. For zero flow, head loss is zero. The output uses zero as the friction-factor placeholder for a stagnant member.
4. From each parent to its child, compute `p_child = p_parent + ρg (z_parent − z_child − h)`. The reported flow and velocity follow the declared from-to direction, so either value can be negative. Reynolds number, head loss, and its two components are magnitudes.
5. Return results in input order. Inspect `warnings` for transitional correlations or negative gauge pressure. A low predicted pressure means the prescribed demand may be infeasible with that supply. A negative gauge value alone cannot determine vapor formation. That check requires local absolute pressure and the fluid vapor pressure at its temperature.

The turbulent factor uses `f = 0.25 / log10(ε/(3.7D) + 5.74/Re^0.9)²`. The node-head network convention, Darcy–Weisbach method, turbulent correlation and lumped losses are described in the EPA manual, chapters 3 and 13. This implementation uses its own tree traversal and transition interpolation. [EPA EPANET 2.2 User Manual](https://nepis.epa.gov/Exe/ZyPURL.cgi?Dockey=P10113EM.txt)

## Reproducible checks

Run `node --test test/hydraulics.test.js` from the repository root. The independent checks include:

- **Laminar line.** A horizontal 12 m × 0.10 m bore carrying 0.0001 m³/s at viscosity 0.001 Pa·s gives a 0.488924 Pa drop by Hagen–Poiseuille.
- **Static column.** A 32 m rise above a 300 kPa gauge source at 1,000 kg/m³ gives −13.8128 kPa gauge at zero flow.
- **Turbulent line.** At Re = 100,000 and relative roughness 0.001, the implicit Colebrook–White equation gives Darcy friction factor 0.022175. The approximate correlation is checked to within 0.9% at this point. [Hydraulic Institute friction equation](https://datatool.pumps.org/fluid-flow-iii/general)
- **Branched piping.** Independent laminar pressure-drop calculations check both leaves, a junction withdrawal, a reversed inlet member, and branch elevation changes.
- **Boundary behavior.** Tests cover zero demand, a local source withdrawal, loss interpolation at regime boundaries, invalid references and malformed or unsupported networks.
