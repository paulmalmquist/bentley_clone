# Structural benchmarks

Run `node --test test/acceptance.test.js` from the project root. These small elastic problems have closed-form solutions independent of the matrix assembly. They check displacements, equilibrium, nominal bending stress, torsion and the mapping between local and global axes.

## Straight cantilever

The packaged `examples/cantilever.json` contains one horizontal tube, fixed at A with a downward 1,000 N point load at B. The length is 2 m, outside diameter 0.100 m, inside diameter 0.090 m, and Young’s modulus 200 GPa. The reference second moment of area is π(D⁴ − d⁴)/64 = 1.68811517745 × 10⁻⁶ m⁴.

| Output | Closed-form target |
| --- | ---: |
| Tip Z translation, −FL³/(3EI) | −7.89835522565 mm |
| Fixed reaction Z | +1,000 N |
| Fixed reaction moment about Y | −2,000 N·m |
| Peak outer-fiber bending stress, FL(D/2)/I | 59.2376641924 MPa |

## Rigid right-angle junction

Two straight tubes share a rigid joint B. Leg AB follows unit vector **u** for length a = 2 m. Leg BC follows perpendicular unit vector **v** for length b = 1.5 m. A 1,000 N force acts at C in direction −**n**, where **n** = **u** × **v**. The tubes have the straight case’s material and section, Poisson ratio 0.3, shear modulus G = E/[2(1 + ν)] and polar moment J = 2I. Gravity, pressure and temperature change are zero.

AB carries constant torque Fb and bending moment of magnitude F(a − s) at distance s from A. BC carries bending moment F(b − t) at distance t from B. Integrating the bending and torsion strain energies gives

```text
U = F²(a³ + b³)/(6EI) + F²ab²/(2GJ)
δ = ∂U/∂F = F[(a³ + b³)/(3EI) + ab²/(GJ)]
```

The calculated tip deflection along the applied load is 28.5574906127 mm. The stored energy is 14.2787453064 J. The fixed reaction force is F**n**, and the fixed reaction moment is F(b**u** − a**v**). The first leg’s torsion has magnitude 1,500 N·m. The second leg has zero torsion. Bending stress compares with Fa(D/2)/I at A and Fb(D/2)/I at B on member BC.

The suite runs this problem first in the XY plane, then in an oblique frame using **u** = (2, 2, 1)/3, **v** = (−2, 1, 2)/3, and **n** = (1, −2, 2)/3. For the oblique case the global reference tip displacement is (−9.519163538, +19.038327075, −19.038327075) mm. The global anchor reaction is (+333.333333, −666.666667, +666.666667) N and (+2333.333333, +333.333333, −833.333333) N·m.

The energy method and its assumptions are described in the University of Auckland’s solid mechanics text. [Energy methods, Part I, Chapter 8](https://pkel015.connect.amazon.auckland.ac.nz/SolidMechanicsBooks/Part_I/BookSM_Part_I/08_Energy/08_Energy_Complete.pdf)

## Acceptance limits

Each component must agree within 10⁻⁸ times the absolute reference plus an absolute floor of 10⁻¹¹ m for displacement, 10⁻⁷ N for force, 10⁻⁷ N·m for moment, or 10⁻³ Pa for stress. These numerical tolerances apply to the two idealized benchmarks. Physical validation of fitting flexibility, restraint behavior and code stress requires separate evidence.
