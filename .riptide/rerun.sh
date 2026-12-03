#!/bin/sh
# Reproduces the Riptide campaign from a fresh clone: builds the program, runs the buyback price drop sweep, refuses
# any errored or panicked run, then rebuilds the risk surface and the assessment. `riptide assess` refuses to overwrite
# an assessment.json or assessment.md whose bytes differ from the ones it renders, so a clean exit means the committed
# report was reproduced. SKIP_BUILD=1 reuses target/deploy/kasor.so.
set -eu
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$REPO_ROOT"
SIM_DIR=.riptide/sim
OUT_DIR=.riptide/sim/artifacts/buyback-drop-sweep
ASSESS_ROOT=.riptide/assess-root

if [ "${SKIP_BUILD:-0}" != 1 ]; then
  ./scripts/build.sh --program-only
fi
sha256sum target/deploy/kasor.so

riptide sim run "$SIM_DIR" --flows 9 --out "$OUT_DIR"

python3 - "$OUT_DIR/guided-sim-run.json" <<'PY'
import json, sys

data = json.load(open(sys.argv[1]))
totals = data.get("totals", {})
failed_iters = [
    i.get("iteration")
    for i in data.get("iterations", [])
    if i.get("status") != "passed"
    or i.get("error") is not None
    or bool(i.get("panic"))
    or i.get("first_failure") is not None
]
if (
    data.get("status") != "passed"
    or totals.get("errors", 0) > 0
    or totals.get("panics", 0) > 0
    or totals.get("unexpected_errors", 0) > 0
    or failed_iters
):
    sys.stderr.write(
        f"Riptide run failed: status={data.get('status')}, totals={totals}, failed_iterations={failed_iters}\n"
    )
    sys.exit(1)
PY

riptide sim surface "$OUT_DIR" --sim "$SIM_DIR" --out "$ASSESS_ROOT"
riptide assess "$ASSESS_ROOT" --input .riptide/assessment-input.json --protocol-name Kasor --brief
