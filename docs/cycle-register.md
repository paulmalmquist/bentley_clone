# Expansion cycle register

Pipework can reconcile a separately recorded cycle history with the ranges in a model. The register preserves each observation's source and keeps its counts attached to the corresponding pair of operating cases. Operators or analysts must assign the observations to the appropriate ranges before importing them.

Open **Code check → Expansion cycle register → Import cycle register** to read a local JSON file in the browser. Each range with observations has a disclosure listing its source records. Loading another model or editing the current one clears the displayed register. The offline HTML edition uses the same workflow.

From the repository root, try the supplied model and register together.

```sh
node bin/pipework.js cycles examples/flex-intake.json verification/flex-intake-cycles.json
```

The packaged register records 12 whole cycles and one half-cycle on the short range (12.5 total). Its second range has no observations.

## Register format

The example assumes the model is named `Service water header` and has an expansion check named `DAILY` between cases `DAY` and `NIGHT`. The two source rows record 2 and 0.5 cycles, giving 2.5 recorded cycles for that range. If the model has configured 4 cycles, the reported difference is −1.5.

```json
{
  "schemaVersion": 1,
  "modelName": "Service water header",
  "entries": [
    {"id":"SHIFT-14A","check":"DAILY","cases":["DAY","NIGHT"],"cycles":2,"source":"Operations log rev C, p. 14, row A"},
    {"id":"SHIFT-14B","check":"DAILY","cases":["NIGHT","DAY"],"cycles":0.5,"source":"Operations log rev C, p. 14, row B"}
  ]
}
```

- The model name and all IDs are case-sensitive. Each entry names both its expansion check and the two endpoint cases. Either case order identifies the same range. A changed case pair on a reused check ID raises an error.
- Give each observation a stable entry ID and record a source that lets a reviewer find it, such as a log revision and row. A duplicate entry ID anywhere in the file makes the audit fail, including a duplicate assigned to a second range. Duplicate physical events given distinct IDs still require source review.
- Enter whole or half cycles greater than zero. Number of cycles is dimensionless. The register accumulates integer half-cycles per range. Both an individual record and its range total must fit within 9,007,199,254,740,991 half-cycles for exact accounting.
- An empty entry list is valid. Every configured expansion range appears in model order, including ranges without source records. For these ranges, `hasRecords` is false and `recordedCycles` is zero. The actual service history remains unknown.
- Keep the model and register revisions with the audit. The model name and case IDs identify the intended ranges. A change to temperatures or geometry under the same IDs calls for reviewing that association again.

## Reading the result

Each range includes its case pair, configured cycle input, recorded total, source rows and `difference = recordedCycles − configuredCycles`. Crossing zero changes only the sign of this bookkeeping difference. The model's configured value can represent equivalent design cycles, while the register contains observations assigned to individual ranges. Code factors, stress-range weighting, remaining life and cumulative fatigue damage require separate calculations. Running the audit leaves the model's design cycle input unchanged.

The JS API is `auditCycles(model, ledger)` from `core/cycle-register.js`. It returns the model name, total number of ledger entries and the per-range records. Invalid models, unresolved ranges and invalid counts produce an error. The CLI adds hashes of the input files for reproducibility.
