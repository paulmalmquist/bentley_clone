# Pipe Stress Infinity cross-check

The executable comparison at [verification/psi_reference.py](../verification/psi_reference.py) builds the same cantilever from [the example model](../examples/cantilever.json) in a separate installation of Pipe Stress Infinity (PSI). It then runs the workbench frame solver and compares signed results. The baseline is PSI commit [840f24f0c93f](https://github.com/denisgomes/psi/tree/840f24f0c93f847ae0ff411322bf38c26731ad05).

## Model and results

A horizontal tube runs 2 m along global X from a fixed anchor. Its outer diameter is 0.100 m, wall thickness 0.005 m, and Young's modulus 200 GPa. The only load is a vertical −1000 N point force at the free end. Both models use linear Euler–Bernoulli bending. PSI operates in its base unit system (metres, newtons, pascals and radians) with Timoshenko shear deformation disabled. Its straight-run code flexibility factor is one. The script invokes the primary static solver with no stress-code postprocessing or design allowables.

| Observable | Workbench | PSI | Unit |
| --- | ---: | ---: | --- |
| Tip translation along global Z | −0.00789835522565 | −0.00789835523065 | m |
| Tip rotation about global Y | +0.00592376641924 | +0.00592376642124 | rad |
| Anchor force on pipe, global Z | +1000 | +1000 | N |
| Anchor moment on pipe, global Y | −2000 | −2000 | N·m |

PSI reports pipe-on-anchor loads. The script reverses that sign to compare with the workbench’s anchor-on-pipe convention. PSI approximates the anchor using finite stiffnesses of 10¹⁵ N/m and 10¹⁵ N·m/rad. The workbench imposes the six anchor constraints exactly. Under this force and moment, the finite anchor adds approximately 5 × 10⁻¹² m of tip deflection and 2 × 10⁻¹² rad of tip rotation. All four observations met the script’s relative tolerance of 10⁻⁷ or absolute tolerance of 10⁻¹² in each observable’s stated unit.

## Reproduction

The comparison uses a separately obtained upstream checkout in an isolated Python environment. The application itself runs without Python or PSI. Run these commands from the workbench repository on a machine with Git, Python 3.12 and Node.js installed.

```bash
git clone https://github.com/denisgomes/psi.git ../psi-reference
git -C ../psi-reference checkout 840f24f0c93f847ae0ff411322bf38c26731ad05
python3.12 -m venv ../psi-reference-env
../psi-reference-env/bin/python -m pip install numpy==1.26.4 scipy==1.13.1 Pint==0.23 Jinja2==3.1.6 tqdm==4.70.2
PYTHONPATH=../psi-reference ../psi-reference-env/bin/python verification/psi_reference.py
```

This comparison exercises one straight elastic span, one support condition and one tip load. Independent analytical tests cover other supported load and restraint combinations. Agreement on this benchmark does not qualify an engineering design or establish equivalence to Bentley AutoPIPE.
