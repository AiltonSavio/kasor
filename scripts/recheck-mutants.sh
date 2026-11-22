#!/usr/bin/env bash
# Audit recheck (Opus): one mutant at a time, rebuilt from a touched source; prints CAUGHT or MISSED per mutant.
set -uo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$PATH"
S=programs/card_margin/src
out=()
apply() { python3 -c "import sys;p,a,b=sys.argv[1:];s=open(p).read();assert a in s,(p,a);open(p,'w').write(s.replace(a,b,1))" "$@"; }
run_mutant() {
  local name=$1 tests=$2; shift 2
  local files=()
  while [ $# -gt 0 ]; do cp "$1" "$1.orig"; files+=("$1"); apply "$1" "$2" "$3"; shift 3; done
  if ./scripts/build.sh >/tmp/recheck-$name-build.log 2>&1; then
    local failed=""
    for t in $tests; do
      cargo test -q -p card_margin --test "$t" >/tmp/recheck-$name-$t.log 2>&1 || failed="$failed $(grep -hE '^    [a-z_0-9]+$' /tmp/recheck-$name-$t.log | sort -u | tr -d ' ' | tr '\n' ' ')"
    done
    if [ -n "$failed" ]; then out+=("$name: CAUGHT by$failed"); else out+=("$name: MISSED"); fi
  else
    out+=("$name: BUILD FAILED")
  fi
  for f in "${files[@]}"; do mv "$f.orig" "$f"; touch "$f"; done
}
run_mutant versions-back-to-current "default_sale settle reclaim draw" \
  "$S/state.rs" "version == VERSION_WITHOUT_SALE || version == VERSION_WITH_SALE || version == LOAN_VERSION" "version == VERSION_WITHOUT_SALE || version == LOAN_VERSION" \
  "$S/instructions/buy_defaulted.rs" "        VERSION_WITH_SALE => {}" "        crate::state::LOAN_VERSION => {}"
run_mutant always-sweep "default_sale" \
  "$S/instructions/buy_defaulted.rs" "let prior = if claim_can_receive(a) {" "let prior = if true {"
run_mutant min-deadline-removed "draw" \
  "$S/instructions/draw.rs" "require!(deadline >= min_deadline, CardMarginError::DeadlineBelowMin);" ""
./scripts/build.sh >/tmp/recheck-final-build.log 2>&1
printf '%s\n' "${out[@]}"
