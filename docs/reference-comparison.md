# Comparing a team reference result

Define the reference independently and record the reference application's exact name, build and case in `source`. Use the model's case-sensitive node and member IDs. Set tolerances before inspecting the results. Convert units and global axes explicitly. The support reactions in Pipework act **on the pipe**. Loads reported as acting on the support require a sign reversal. A comparison file can contain a subset of results; the output covers only the supplied rows.

```json
{
  "source": "Independent hand calculation, straight cantilever, 1 kN tip load",
  "checks": [
    {"case":"TIP","id":"B","quantity":"uz_m","expected":-0.00789835522565,"absoluteTolerance":1e-11,"relativeTolerance":1e-8}
  ]
}
```

| Output | Accepted quantity keys | Reference location |
|---|---|---|
| Displacement and rotation | ux_m, uy_m, uz_m, rx_rad, ry_rad, rz_rad | Structural node, global axes |
| Force and moment on pipe | fx_N, fy_N, fz_N, mx_Nm, my_Nm, mz_Nm | Structural node, global axes |
| Dry axial fit-up movement and support reaction | fitDisplacement_m, fitReaction_N | Fixture node. Positive points along the reported global axis. Reaction acts on the fixture. |
| Dry axial fit-up extension and force | extension_m, axialForce_N | Fixture member. Elongation and tension are positive in either member orientation. |
| Nominal stresses | bending_Pa, axialFrom_Pa, axialTo_Pa, torsion_Pa, hoop_Pa | Member; axial stress is tension-positive |
| Gauge pressure and piezometric head | pressure_Pa, head_m | Hydraulic node, omit case |
| Flow and irreversible head loss | flow_m3s, headLoss_m | Hydraulic member, omit case. Flow is positive from declared start to end. |

Each row passes when `|actual − expected| ≤ absoluteTolerance + relativeTolerance × |expected|`. Absolute tolerance is expressed in the quantity's units; relative tolerance is dimensionless. For an expected zero, the absolute tolerance controls acceptance. The command checks only the named quantities. Comparing a local fitting or design-code stress to nominal beam bending would test different physical quantities.

```sh
node bin/pipework.js compare examples/cantilever.json verification/cantilever-reference.json
node bin/pipework.js compare examples/dry-fit-up.json verification/dry-fit-up-reference.json
```

Exit status 0 means every supplied comparison passed. Status 1 means invalid inputs, unmatched references or an analysis failure. Status 2 means a numerical difference exceeded its limit.
