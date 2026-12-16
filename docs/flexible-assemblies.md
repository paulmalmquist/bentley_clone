# Flexible assembly records and bench measurements

Use **Flexible assembly intake** in the model library to try this workflow. Select a member, enter the supplier reference and revision in the member editor, then compare the supplier's stated stiffness with measurements from an independent bench sheet. Export the supplier record to retain both entered and missing fields. The example uses synthetic values for demonstration.

## Recording the assembly

An optional `members[].flexibleAssembly` marks the physical assembly installed between a member's endpoints. A supplier specification sheet typically distinguishes spring rates, restraint hardware and pressure-related properties. Pipework preserves the supplied values and their revision. Its checklist describes data entry for this workflow. Component selection, qualification and review against the governing code edition require separate evidence. [Supplier specification sheet](https://microflexinc.squarespace.com/s/EJ-SUBMITTALS-FORM-2014.pdf) · [Expansion Joint Manufacturers Association](https://www.ejma.org/)

| Input | Meaning |
|---|---|
| `kind` | `bellows` or `hose`. This is the only field needed to start a draft. |
| `manufacturer`, `partNumber`, `datasheet`, `revision` | Identify the source of the recorded properties. The datasheet field accepts a document number or other plain-text reference. |
| `installationLength` | Supplier length in m. |
| `axialStiffness`, `lateralStiffness` | Positive supplier rates in N/m. |
| `axialTravelRange` | Documented minimum and maximum extension in m, measured from installed length. A signed interval including zero is required for the dry fit-up solve. |
| `angularStiffness` | Positive supplier rate in N·m/rad. |
| `effectiveArea` | Supplied effective area in m². |
| `restraint` | `tied`, `unrestrained` or `unknown`. |

Both checklists use the four source fields and installation length. Bellows also require the three rates, area and an identified restraint configuration for the inventory to report all fields recorded. A hose may include any documented rates. Omit an unknown numerical property. Zero is a numerical input and is rejected for these properties.

For a guided, ambient fixture with a documented rate and travel interval on every assembly, Structural reports axial extension, force and fixture reactions. The calculation record includes the supplier sources and the full-precision solution. For other cases, exporting the report provides the current inventory and the reason a structural result is unavailable. Hydraulic analysis, EPANET export and B31.3 assessment remain unavailable for models with flexible assemblies. Effective area and restraint type are supplier records only for pressurized or tied assemblies. [Dry axial fit-up workflow and hand checks](dry-fit-up.md)

## Checking a bench sheet

Each measurement window supplies an axis, two independently recorded readings, and an absolute and relative tolerance. Each reading contains displacement and applied load in that order. For angular readings enter radians and applied moment in N·m. Identify the tested member, supplier part number, datasheet and datasheet revision, plus the independent bench source and its revision. The three supplier identifiers must match the current assembly before a rate is compared. [Example measurement record](../examples/flex-intake-bench.json)

The measured secant stiffness is the change in applied load divided by the change in displacement. A constant preload cancels. Readings may be supplied in either order when displacement and load are reversed together. A zero span is unusable. A window passes when the measured rate is positive and its absolute difference from the supplier rate is at most the absolute tolerance plus the relative tolerance times the supplier rate. Absolute tolerance has the units of the rate. Relative tolerance is dimensionless.

| Example window | Independent calculation | Expected verdict |
|---|---|---|
| Axial | (70 − 10) N / (0.004 − 0.001) m = 20,000 N/m | Matches the recorded 20,000 N/m |
| Lateral | (37 − 1) N / 0.01 m = 3,600 N/m | Difference of 600 N/m exceeds the entered 150 N/m tolerance |
| Angular | (21 − 9) N·m / (0.2 − 0.1) rad = 120 N·m/rad | Matches the recorded 120 N·m/rad |

The verdict applies to the supplied windows. It does not characterize response beyond those readings, qualify a hose or joint for service, or establish a stress, pressure rating or fatigue life. The CLI emits separate SHA-256 digests for the exact model and measurement file.

```sh
node bin/pipework.js assemblies examples/flex-intake.json
node bin/pipework.js bench examples/flex-intake.json examples/flex-intake-bench.json
node bin/pipework.js report examples/flex-intake.json Rest > supplier-record.html
```

For `bench`, exit status 0 means all supplied windows passed, 2 means a measured rate missed its criterion, and 1 indicates an invalid input, stale supplier reference, or another processing error.
