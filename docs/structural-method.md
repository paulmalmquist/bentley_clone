# Structural model and result conventions

The structural calculation treats each straight centerline segment as a prismatic Euler–Bernoulli space-frame element. It assumes a slender, isotropic, linearly elastic circular tube, rigid member-to-member joints, infinitesimal displacements and rotations, and small strains. Every node has three global translations in metres and three right-hand rotations in radians. A restrained degree of freedom has zero displacement by default. A load case can prescribe its translation or rotation. An unrestrained degree of freedom can have a bilateral linear spring to stationary ground. A corner shares translations and rotations across members. A real bend or branch fitting requires additional flexibility and local stress modelling.

## Section and assembly

For outside diameter D, wall t and bore d = D − 2t, the metal area is A = π(D² − d²)/4, second moment I = π(D⁴ − d⁴)/64, and torsional constant J = 2I. Each member combines axial rigidity EA, torsional rigidity GJ and bending rigidity EI in both local planes. G = E/[2(1 + ν)]. The model uses one consistent SI system.

Local x points from the first node to the second node. Local y is the normalized cross product of global Z and local x. When the absolute projection of local x on global Z is at least 0.9, global Y replaces Z as the reference. Local z = local x × local y. This convention determines the signed axes of reported member actions. The stiffness matrices and equivalent loads are rotated into the global system and added at shared nodes.

Case acceleration acts on the metal mass and contained-fluid mass along the span. Each uniform transverse load q contributes end forces qL/2 and opposing fixed-end equivalent nodal couples of magnitude qL²/12. Thermal strain αΔT produces opposing equivalent axial nodal forces of magnitude EAαΔT. These terms enter the global right-hand side alongside user forces and couples. The pressure input is uniform differential pressure and is used only for the nominal hoop stress calculation. Pressure thrust, longitudinal pressure stress, pressure-induced extension, buoyancy and fluid momentum loads require their own physical model.

Each spring adds its stiffness to the corresponding global diagonal. Translational stiffness is in N/m, rotational stiffness in N·m/rad. A spring resists both positive and negative motion with the same stiffness. At a displaced anchor, the prescribed value enters the free load vector as −Kfc·uc. The solver eliminates prescribed degrees of freedom, scales the free stiffness matrix by its diagonal and uses a Cholesky factorization. A scaled pivot at or below 10⁻¹² terminates analysis as unstable or ill-conditioned. An unconstrained component, near-mechanism or extreme stiffness contrast may trigger this diagnostic. The calculation does not add artificial support stiffness.

## Reading the results

| Field | Meaning |
| --- | --- |
| Node translation / rotation | Solved global displacement at each entered node, in m and rad. An interior deflection extremum can lie between nodes. Subdivide a member to inspect intermediate displacement. |
| Reaction force / moment | Restraint action **on the frame**, in global N and N·m. Reverse the sign for the frame load on the support. Reaction on each fixed degree of freedom is the corresponding entry of Ku − f. The reaction on each spring-supported degree of freedom is −k·u, where k is its stiffness and u is the signed displacement or rotation. |
| Equilibrium | Vector sums of external forces and moments, including weight and support actions. Moments use the first node as origin and the undeformed centerline. The reported tolerances combine an absolute floor and a load-scaled relative term. |
| Local end forces | Actions **on the member** at its ends, recovered from local ku minus equivalent loads. Order at each end is Fx, Fy, Fz, Mx, My, Mz, with the first end first. Forces and couples are in N and N·m. |
| Maximum bending moment / station | Largest resultant bending moment anywhere along the span, in N·m. Station is a fraction from 0 at the first endpoint to 1 at the second. |
| Maximum bending stress | Unsigned extreme-fibre elastic bending stress = maximum resultant moment × (D/2)/I, in Pa. Excludes axial, torsional, pressure and local fitting stresses. |
| Axial stress at each end | Section axial force divided by metal area. Tension is positive. The two end values bound the linear axial stress along the span under uniform body load. |
| Torsional shear | Gross-section outer-fibre magnitude abs(T)·(D/2)/J from end torque, in Pa. |
| Nominal hoop stress | Thin-wall membrane estimate p·d/(2t), in Pa, using bore diameter and nominal wall. Thick walls require a through-wall stress analysis. |

To recover bending, use the first-end actions and uniform local body load to form the section moments at distance x along the element. The sign convention yields My(x) = −My₀ − Fz₀x − qz x²/2 and Mz(x) = −Mz₀ + Fy₀x + qy x²/2. The maximum resultant occurs at an endpoint or a real interior root of the derivative of My² + Mz². The solver checks those candidates, including the midspan peak for a uniformly loaded simple span. Nodal displacement and rotation output does not use this stress recovery.

Each load case is solved independently. The result does not establish code compliance, allowable stress, fatigue life or suitability for service. Moving spring bases, gaps, friction, nonlinear geometry, local stress concentration, elbow ovalization, dynamic response and thermal or fluid transients are outside this calculation.

## Verification

The test suite uses independently computed beam formulas, a pin–roller span with an interior moment maximum, vertical-member torsion, translating and rotating anchors, spring load sharing and equilibrium, fixed and free thermal expansion, membrane stress, and mesh-subdivision invariance. The tests also challenge singular and numerically excessive inputs. These are numerical checks of the stated idealizations. Benchmarking against an independent reference analysis with measured dimensions and agreed supports remains a separate engineering qualification activity.

- [Engineering LibreTexts, beam deflections from applied bending moments](https://eng.libretexts.org/Bookshelves/Materials_Science/TLP_Library_I/07%3A_Bending_and_Torsion_of_Beams/7.05%3A_Section_5-)
- [Engineering LibreTexts, thin-walled pressure vessels](https://eng.libretexts.org/Bookshelves/Mechanical_Engineering/Strength_of_Materials/13%3A_Thin-Walled_Pressure_Vessels)

## Whole-model equilibrium

The calculation report sums the applied nodal forces and couples, each straight member's total uniform body load at its centroid, and all reactions acting on the pipe. Moments are taken about the first model node to avoid unnecessary dependence on coordinate origin. It reports the residual vectors in N and N·m and compares each magnitude with an absolute floor of 10⁻⁵ plus 10⁻⁸ times the sum of the corresponding action magnitudes. This independently checks force and moment accounting. It does not qualify the element idealization or the supplied engineering inputs.
