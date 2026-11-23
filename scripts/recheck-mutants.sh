#!/usr/bin/env bash
# Mutation check: one mutant at a time, rebuilt and tested whole. Prints CAUGHT (with the failing tests), BUILD FAILED
# (the compiler stopped it; first error shown) or MISSED per mutant. A pattern that is not in the source prints
# PATTERN NOT FOUND for that mutant, skips it, and the script exits non-zero at the end. Run it on the VPS.
set -uo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$PATH"
S=programs/card_margin/src
LOG=${TMPDIR:-/tmp}/recheck
status=0
apply() { python3 -c "import sys;p,a,b=sys.argv[1:];s=open(p).read()
if a not in s: sys.exit(1)
open(p,'w').write(s.replace(a,b,1))" "$@"; }
run_mutant() {
  local name=$1; shift
  local files=() ok=1
  while [ $# -gt 0 ]; do
    [ -f "$1.orig" ] || { cp "$1" "$1.orig"; files+=("$1"); }
    apply "$1" "$2" "$3" || { echo "$name: PATTERN NOT FOUND in $1: $2"; ok=0; status=1; }
    shift 3
  done
  if [ $ok = 1 ]; then
    if ./scripts/build.sh >"$LOG-$name-build.log" 2>&1; then
      cargo test -q -p card_margin --no-fail-fast >"$LOG-$name-test.log" 2>&1
      failed=$(grep -hE '^    [a-z_0-9]+$' "$LOG-$name-test.log" | sort -u | tr -d ' ' | tr '\n' ' ')
      if [ -n "$failed" ]; then echo "$name: CAUGHT by: $failed" | cut -c1-600; else echo "$name: MISSED"; fi
    else
      echo "$name: BUILD FAILED: $(grep -hE '^error' -A1 "$LOG-$name-build.log" | head -2 | tr '\n' ' ' | cut -c1-300)"
    fi
  fi
  for f in "${files[@]}"; do mv "$f.orig" "$f"; touch "$f"; done
}
VERSIONS="[VERSION_WITHOUT_SALE, VERSION_WITH_SALE];"
run_mutant list-loses-1 $S/state.rs "$VERSIONS" "[VERSION_WITH_SALE, VERSION_WITH_SALE];"
run_mutant list-loses-2 $S/state.rs "$VERSIONS" "[VERSION_WITHOUT_SALE, VERSION_WITHOUT_SALE];"
run_mutant loan-version-3 $S/state.rs "pub const LOAN_VERSION: u8 = 2;" "pub const LOAN_VERSION: u8 = 3;"
run_mutant receipt-fix-reverted $S/instructions/buy_defaulted.rs \
  "if view.frozen || (view.amount > 0 && !claim_can_receive) {" "if view.frozen || !claim_can_receive {"
run_mutant wrapping-sub $S/instructions/buy_defaulted.rs "now.saturating_sub(start)" "now.wrapping_sub(start)"
run_mutant loan-number-check-removed $S/instructions/buy_defaulted.rs "loan.loan_number == expected_loan_number," "true,"
run_mutant fee-check-removed $S/instructions/draw.rs "require!(fee <= max_fee, CardMarginError::FeeAboveMax);" ""
run_mutant min-deadline-removed $S/instructions/draw.rs \
  "require!(deadline >= min_deadline, CardMarginError::DeadlineBelowMin);" ""
./scripts/build.sh >"$LOG-final-build.log" 2>&1
exit $status
