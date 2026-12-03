# Running Riptide on Kasor

The `.riptide/sim` guided simulation crate is already authored and pinned (do **not** re-run `riptide sim generate`, which would overwrite `.riptide/sim/Cargo.toml`, `Cargo.lock`, and `src/main.rs`).

## Quick Start

```bash
./scripts/build.sh
.riptide/rerun.sh
riptide sim surface .riptide/sim/artifacts/buyback-drop-sweep --sim .riptide/sim --out .riptide/assess-root
riptide assess .riptide/assess-root --input .riptide/assessment-input.json --protocol-name "Kasor" --brief
```

## Step-by-Step

1. Build the SBF program binaries (`target/deploy/kasor.so`, `target/deploy/cc_stub.so`) and IDL:
   `./scripts/build.sh`
2. Run the maintained 9-flow guided-simulation sweep and verify zero errored/panicked iterations:
   `.riptide/rerun.sh`
3. Surface the sweep results into campaign-cartography artifacts:
   `riptide sim surface .riptide/sim/artifacts/buyback-drop-sweep --sim .riptide/sim --out .riptide/assess-root`
4. Generate the deterministic assessment report (`assessment.md`, `assessment.json`, `brief.html`, `brief.pdf`):
   `riptide assess .riptide/assess-root --input .riptide/assessment-input.json --protocol-name "Kasor" --brief`

## Layout

- `.riptide/adapters/kasor.toml` — protocol adapter metadata for `kasor`.
- `.riptide/sim/` — authored guided-simulation crate (pinned `riptide-sim` revision, 9-flow `lending.v1` sweep, exact Anchor negative controls).
- `.riptide/rerun.sh` — maintained replay wrapper outside the generated artifact directory; fails nonzero if any iteration fails or errors.
- `.riptide/assess-root/` — versioned cartography and assessment deliverables.
