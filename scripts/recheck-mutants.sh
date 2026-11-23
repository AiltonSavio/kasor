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
# Not here, on purpose: removing the explicit `amount <= forfeited_unpaid` check in repay_forfeited is an equivalent mutant.
# The later `checked_sub` fails with the same error and the whole transaction, transfer included, rolls back.
VERSIONS="[VERSION_WITHOUT_FORFEIT, VERSION_WITH_FORFEIT];"
run_mutant list-loses-1 $S/state.rs "$VERSIONS" "[VERSION_WITH_FORFEIT, VERSION_WITH_FORFEIT];"
run_mutant list-loses-2 $S/state.rs "$VERSIONS" "[VERSION_WITHOUT_FORFEIT, VERSION_WITHOUT_FORFEIT];"
run_mutant loan-version-3 $S/state.rs "pub const LOAN_VERSION: u8 = 3;" "pub const LOAN_VERSION: u8 = 4;"
run_mutant receipt-fix-reverted $S/instructions/forfeit.rs \
  "if view.frozen || (view.amount > 0 && !claim_can_receive) {" "if view.frozen || !claim_can_receive {"
run_mutant version-check-removed $S/instructions/forfeit.rs "VERSION_WITHOUT_FORFEIT => return err!(CardMarginError::ForfeitNeedsVersion3)," "VERSION_WITHOUT_FORFEIT => {}"
run_mutant opening-time-removed $S/instructions/forfeit.rs "require!(now >= start, CardMarginError::ForfeitNotOpen);" ""
run_mutant opening-time-off-by-one $S/instructions/forfeit.rs "require!(now >= start, CardMarginError::ForfeitNotOpen);" "require!(now > start, CardMarginError::ForfeitNotOpen);"
run_mutant forfeit-without-treasury-check $S/instructions/forfeit.rs "a.config.treasury != Pubkey::default()," "true,"
run_mutant card-to-caller $S/instructions/forfeit.rs "new_owner: &a.treasury," "new_owner: &a.caller,"
run_mutant treasury-unchecked $S/instructions/forfeit.rs "#[account(address = config.treasury @ CardMarginError::WrongTreasury)]" ""
run_mutant forfeited-total-not-moved $S/instructions/forfeit.rs ".checked_add(principal)" ".checked_add(0)"
run_mutant open-total-not-reduced $S/instructions/forfeit.rs ".checked_sub(principal)" ".checked_sub(0)"
run_mutant player-rent-not-returned $S/instructions/forfeit.rs "close = player," ""
run_mutant loan-number-check-removed $S/instructions/forfeit.rs "loan.loan_number == expected_loan_number," "true,"
run_mutant treasury-can-be-reset $S/instructions/set_treasury.rs "config.treasury == Pubkey::default()," "true,"
run_mutant draw-without-treasury $S/instructions/draw.rs "config.treasury != Pubkey::default()," "true,"
run_mutant cap-ignores-forfeited $S/instructions/draw.rs ".checked_add(config.forfeited_unpaid)" ".checked_add(0)"
run_mutant repay-without-transfer $S/instructions/repay_forfeited.rs "    token::transfer_checked(" "    std::mem::drop((" \
  $S/instructions/repay_forfeited.rs "        a.usdc_mint.decimals,
    )?;" "        a.usdc_mint.decimals,
    ));"
run_mutant forfeit-accepts-version-2 $S/instructions/forfeit.rs "VERSION_WITH_FORFEIT => {}" "VERSION_WITH_FORFEIT | 2 => {}"
run_mutant migrate-version-not-bumped $S/instructions/migrate_config.rs "        version: CONFIG_VERSION," "        version: old.version,"
run_mutant repay-total-not-lowered $S/instructions/repay_forfeited.rs ".checked_sub(amount)" ".checked_sub(0)"
run_mutant migrate-any-signer $S/instructions/migrate_config.rs "    require_keys_eq!(
        old.admin,
        ctx.accounts.admin.key(),
        CardMarginError::NotAdmin
    );" ""
run_mutant migrate-in-place-version-bump $S/instructions/migrate_config.rs "data[8..].fill(0);" "" \
  $S/instructions/migrate_config.rs "migrated.serialize(&mut &mut data[8..])?;" "data[8] = CONFIG_VERSION;"
run_mutant migrate-tail-not-zeroed $S/instructions/migrate_config.rs "data[8..].fill(0);" "data[8..].fill(1);"
run_mutant fee-check-removed $S/instructions/draw.rs "require!(fee <= max_fee, CardMarginError::FeeAboveMax);" ""
run_mutant min-deadline-removed $S/instructions/draw.rs \
  "require!(deadline >= min_deadline, CardMarginError::DeadlineBelowMin);" ""
./scripts/build.sh >"$LOG-final-build.log" 2>&1
exit $status
