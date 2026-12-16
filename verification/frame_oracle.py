"""Independent 3D frame oracle for differential testing of core/frame.js.

Written from the textbook formulation (local 12x12 Euler-Bernoulli stiffness,
direction-cosine transformation T, K_global = T^T K_local T) with numpy's
general dense solver. It shares no code, local-axis convention or factorisation
with the JavaScript solver. Usage:

    python3 -I verification/frame_oracle.py < cases.json > oracle.json

Input: a JSON list of {"model": <Pipework model>, "case": <case id>}.
Output: a JSON list of {"translation", "rotation", "reactionForce",
"reactionMoment"} per node plus member invariants (axial force, torque,
peak resultant bending moment from dense sampling).
"""
import json
import sys

import numpy as np


def local_axes(a, b):
    d = b - a
    length = float(np.linalg.norm(d))
    x = d / length
    # Deliberately a different reference vector rule from frame.js. For a
    # circular section the global response cannot depend on this choice.
    ref = np.array([1.0, 0.0, 0.0]) if abs(x[0]) < 0.5 else np.array([0.0, 1.0, 0.0])
    z = np.cross(x, ref)
    z /= np.linalg.norm(z)
    y = np.cross(z, x)
    return length, np.vstack([x, y, z])


def k_local(L, E, G, A, I, J):
    k = np.zeros((12, 12))
    ea, gj = E * A / L, G * J / L
    k[0, 0] = k[6, 6] = ea
    k[0, 6] = k[6, 0] = -ea
    k[3, 3] = k[9, 9] = gj
    k[3, 9] = k[9, 3] = -gj
    a, b, c, d = 12 * E * I / L**3, 6 * E * I / L**2, 4 * E * I / L, 2 * E * I / L
    # x-y plane: v (1, 7) and theta_z (5, 11)
    for (i, j, v) in [(1, 1, a), (7, 7, a), (1, 7, -a), (1, 5, b), (1, 11, b), (5, 7, -b),
                      (7, 11, -b), (5, 5, c), (11, 11, c), (5, 11, d)]:
        k[i, j] = k[j, i] = v
    # x-z plane: w (2, 8) and theta_y (4, 10)
    for (i, j, v) in [(2, 2, a), (8, 8, a), (2, 8, -a), (2, 4, -b), (2, 10, -b), (4, 8, b),
                      (8, 10, b), (4, 4, c), (10, 10, c), (4, 10, d)]:
        k[i, j] = k[j, i] = v
    return k


def solve(model, case_id):
    lc = next(c for c in model["cases"] if c["id"] == case_id)
    nodes = model["nodes"]
    idx = {n["id"]: i for i, n in enumerate(nodes)}
    secs = {s["id"]: s for s in model["sections"]}
    n = 6 * len(nodes)
    K = np.zeros((n, n))
    F = np.zeros(n)
    g = np.array(lc["gravity"], float)
    elems = []
    degree = np.zeros(len(nodes), dtype=int)
    point_loads = np.zeros((len(nodes), 6))
    for m in model["members"]:
        s = secs[m["section"]]
        i, j = idx[m["from"]], idx[m["to"]]
        degree[i] += 1
        degree[j] += 1
        pa = np.array([nodes[i][k] for k in "xyz"], float)
        pb = np.array([nodes[j][k] for k in "xyz"], float)
        L, lam = local_axes(pa, pb)
        do, t, E, nu = s["outerDiameter"], s["wallThickness"], s["youngModulus"], s["poissonRatio"]
        di = do - 2 * t
        A = np.pi / 4 * (do**2 - di**2)
        I = np.pi / 64 * (do**4 - di**4)
        J = 2 * I
        G = E / (2 * (1 + nu))
        w = s["density"] * A + lc["fluidDensity"] * np.pi * di**2 / 4
        q = lam @ (w * g)  # local distributed load per length
        kl = k_local(L, E, G, A, I, J)
        fl = np.zeros(12)
        fl[0] = fl[6] = q[0] * L / 2
        fl[1] = fl[7] = q[1] * L / 2
        fl[2] = fl[8] = q[2] * L / 2
        fl[5], fl[11] = q[1] * L**2 / 12, -q[1] * L**2 / 12
        fl[4], fl[10] = -q[2] * L**2 / 12, q[2] * L**2 / 12
        nt = E * A * s["thermalExpansion"] * lc["deltaTemperature"]
        fl[0] -= nt
        fl[6] += nt
        T = np.kron(np.eye(4), lam)
        dofs = list(range(6 * i, 6 * i + 6)) + list(range(6 * j, 6 * j + 6))
        K[np.ix_(dofs, dofs)] += T.T @ kl @ T
        F[dofs] += T.T @ fl
        elems.append((m["id"], dofs, T, kl, fl, q, L, do, I))
    for ld in lc["nodalLoads"]:
        o = 6 * idx[ld["node"]]
        applied = np.array(ld["force"] + ld["moment"], float)
        F[o:o + 6] += applied
        point_loads[o // 6] += applied
    springs = np.zeros(n)
    fixed = np.zeros(n, bool)
    for i, nd in enumerate(nodes):
        fixed[6 * i:6 * i + 6] = nd["restraints"]
        if "springs" in nd:
            springs[6 * i:6 * i + 6] = nd["springs"]
    Ks = K + np.diag(springs)
    u = np.zeros(n)
    for mo in lc.get("supportMotions", []):
        o = 6 * idx[mo["node"]]
        u[o:o + 6] = mo["translation"] + mo["rotation"]
    fr = ~fixed
    rhs = F[fr] - Ks[np.ix_(fr, fixed)] @ u[fixed]
    u[fr] = np.linalg.solve(Ks[np.ix_(fr, fr)], rhs)
    R = K @ u - F
    R[fr] = -springs[fr] * u[fr]
    out_nodes = []
    for i, nd in enumerate(nodes):
        o = 6 * i
        out_nodes.append({"id": nd["id"], "translation": u[o:o + 3].tolist(), "rotation": u[o + 3:o + 6].tolist(),
                          "reactionForce": R[o:o + 3].tolist(), "reactionMoment": R[o + 3:o + 6].tolist()})
    def free_tip(node):
        dofs = slice(6*node, 6*node+6)
        return degree[node] == 1 and fr[dofs].all() and not springs[dofs].any()

    out_members = []
    for (mid, dofs, T, kl, fl, q, L, do, I) in elems:
        p = kl @ (T @ u[dofs]) - fl  # local end actions on the member
        # At a free terminal node its applied load is the exact member-end action.
        # Use statics there instead of differencing large stiffness-displacement
        # terms to recover a tiny bending moment on a moving, unloaded free branch.
        i, j = dofs[0] // 6, dofs[6] // 6
        if free_tip(i):
            p[:6] = T[:6, :6] @ point_loads[i]
        elif free_tip(j):
            force, couple = (T[6:, 6:] @ point_loads[j]).reshape(2, 3)
            arm = np.array([L, 0., 0.])
            p[:3] = -force - q * L
            p[3:6] = -couple - np.cross(arm, force + q * L / 2)
        xs = np.linspace(0.0, L, 4001)
        # Moment about the cut at x of everything acting on the free body [0, x]:
        # start couple, start force with arm (-x, 0, 0), and the distributed load.
        my = p[4] + p[2] * xs + q[2] * xs**2 / 2
        mz = p[5] - p[1] * xs - q[1] * xs**2 / 2
        mmax = float(np.max(np.hypot(my, mz)))
        out_members.append({"id": mid, "axial": float(abs(p[0])), "torque": float(abs(p[3])),
                            "peakMoment": mmax, "peakStress": mmax * do / 2 / I})
    return {"nodes": out_nodes, "members": out_members}


if __name__ == "__main__":
    jobs = json.load(sys.stdin)
    json.dump([solve(j["model"], j["case"]) for j in jobs], sys.stdout)
