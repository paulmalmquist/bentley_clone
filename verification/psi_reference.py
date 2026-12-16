"""Run the cantilever fixture through an external installation of Pipe Stress Infinity."""
import json
import math
from pathlib import Path
import subprocess

from psi.app import App
from psi.codes.b311 import B31167
from psi.elements import Run
from psi.loadcase import LoadCase
from psi.loads import Force
from psi.material import Material
from psi.model import Model
from psi.point import Point
from psi.sections import Pipe
from psi.solvers.static import solve
from psi.supports import Anchor


ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / "examples" / "cantilever.json"


def psi_reference(data):
    first, last = data["nodes"]
    section, = data["sections"]
    member, = data["members"]
    case, = data["cases"]
    load, = case["nodalLoads"]
    if (first["restraints"] != [True] * 6 or any(last["restraints"])
            or [member["from"], member["to"]] != [first["id"], last["id"]]
            or load["node"] != last["id"] or any(case["gravity"])
            or case["pressure"] or case["deltaTemperature"]):
        raise ValueError("Expected a single anchored pipe with an isolated tip load")
    app = App()
    model = Model("benchmark")
    model.settings.units = "base"  # PSI uses m, N, Pa and rad in base units.
    model.settings.timoshenko = False
    Pipe("explicit section", section["outerDiameter"], section["wallThickness"])
    material = Material("explicit constants")
    material.ymod.value = section["youngModulus"]
    material.nu.value = section["poissonRatio"]
    material.alp.value = section["thermalExpansion"]
    material.rho.value = section["density"]
    B31167("straight-run flexibility")  # supplies PSI's unity flexibility for the straight member
    anchor_pt = Point(1, *[first[k] for k in "xyz"])
    run = Run(2, *[last[k] - first[k] for k in "xyz"])
    tip_pt = app.points(2)
    anchor = Anchor("base", anchor_pt.name)
    anchor.translation_stiffness = 1e15  # N/m
    anchor.rotation_stiffness = 1e15  # N m/rad
    anchor.apply([run])
    Force("point load", 1, tip_pt.name, *load["force"], *load["moment"]).apply([run])
    lc = LoadCase("tip", "ope", [Force], [1])
    # Execute upstream primary static analysis with coherent SI, excluding the
    # unrelated optional operating-code postprocessing stage.
    app.units.disable()
    try:
        solve(model, lc)
    finally:
        app.units.enable()
    tip = lc.movements[tip_pt]
    anchor_actions = lc.reactions[anchor_pt]
    return [tip.dz, tip.ry, -anchor_actions.fz, -anchor_actions.my]


def frame_result():
    js = """
        import { readFileSync } from 'node:fs';
        import { solveFrame } from './core/frame.js';
        const model = JSON.parse(readFileSync('examples/cantilever.json', 'utf8'));
        const [a, b] = solveFrame(model, model.cases[0].id).nodes;
        console.log(JSON.stringify([b.translation[2], b.rotation[1], a.reactionForce[2], a.reactionMoment[1]]));
    """
    output = subprocess.check_output(["node", "--input-type=module", "-e", js], cwd=ROOT, text=True)
    return json.loads(output)


def main():
    independent = psi_reference(json.loads(FIXTURE.read_text(encoding="utf-8")))
    observed = frame_result()
    labels = ["tip dz (m)", "tip ry (rad)", "anchor Fz (N)", "anchor My (N m)"]
    passed = True
    for label, ref, value in zip(labels, independent, observed):
        ok = math.isclose(ref, value, rel_tol=1e-7, abs_tol=1e-12)
        print(f"{label:18s} PSI {ref:.12g}   frame {value:.12g}   {'PASS' if ok else 'FAIL'}")
        passed = passed and ok
    if not passed:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
