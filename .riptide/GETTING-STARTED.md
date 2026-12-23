# Running Riptide on Kasor

The `.riptide/sim` guided simulation crate is authored by hand and pinned (do **not** run `riptide sim generate`, which
would overwrite `.riptide/sim/Cargo.toml`, `Cargo.lock` and `src/main.rs`).

## Quick start

Needs the Solana toolchain (`cargo build-sbf`, platform tools v1.58), rustc 1.97.1 (pinned in
`.riptide/sim/rust-toolchain.toml`) and the `riptide` CLI.

```bash
.riptide/rerun.sh
```

It builds `target/deploy/kasor.so` (`./scripts/build.sh --program-only`; `SKIP_BUILD=1` reuses it), downloads
Collector Crypt's `cc_buyback` (`scripts/fetch-cc-buyback.py`), prints both sha256s, runs the sweep and fails if any
run errored or panicked, then rebuilds the risk surface and the assessment.
`riptide assess` refuses to overwrite an `assessment.json` or `assessment.md` whose bytes differ from what it renders,
so a clean exit means the committed report was reproduced. `brief.pdf` is outside that check and carries its render
date, so every run rewrites it.

## The campaign

- One Core Card Loan at the launch settings: a 100 USDC Pool, a 100 USDC cap, a 35 USDC largest Loan, a 90% share
  (`max_draw_bps` 9000) and a 1% fee. The Loan is drawn at the full share of a 38 USDC Buyback Price: 34.20 USDC
  principal, 0.342 USDC fee, 34.542 USDC debt.
- The axis is `buyback_price_drop_bps`, 0 to 1500 in steps of 100, three seeds each (48 runs).
- The sim runs on `riptide-sim` 247845a (LiteSVM 0.18.3, mainnet's active features), which loads the sBPF v3 build.
  LiteSVM before 0.18 refuses that format. The committed report was rendered by the `riptide` CLI 0.12.0 from source
  f5eb65c; another CLI may render different bytes, and `riptide assess` then refuses to overwrite the report.

## Layout

- `.riptide/adapters/kasor.toml`: adapter metadata for `kasor`.
- `.riptide/sim/`: the guided-simulation crate (`Riptide.toml` holds the sweep, `src/flows.rs` the flows and negative
  controls, `src/invariants.rs` the checks).
- `.riptide/assessment-input.json`: the report's claim, boundaries and coverage rows, folded in by `riptide assess`.
- `.riptide/assess-root/`: the assessment (`assessment.md`, `assessment.json`, `brief.html`, `brief.pdf`) and the
  surface it is built from.
- `.riptide/sim/artifacts/buyback-drop-sweep/guided-sim-run.json`: the sweep's raw results.
