#!/usr/bin/env bash
# Mutation check: runs the clean build and suite first, then one mutant at a time, rebuilt and tested whole.
# Per mutant it prints CAUGHT (with the failing tests), EXPECTED BUILD FAILURE (the version assertion's own message),
# or one of the failures below. The script exits non-zero when: the clean build or suite fails; a mutant is MISSED; a
# build fails for any reason but the version assertion's text; a pattern is not in the source; or the final rebuild
# of the restored sources fails. The sources are restored on exit, interruption included. Run it on the VPS and do not
# sync files to it while it runs.
set -uo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$PATH"
S=programs/card_margin/src
LOG=${TMPDIR:-/tmp}/recheck
ASSERTION="LOAN_VERSION is not in SUPPORTED_VERSIONS"
status=0
touched=()
restore() {
  for f in "${touched[@]+"${touched[@]}"}"; do
    if [ -f "$f.orig" ]; then mv "$f.orig" "$f"; touch "$f"; fi
  done
  touched=()
}
trap 'restore' EXIT
trap 'restore; exit 130' INT TERM
apply() { python3 -c "import sys;p,a,b=sys.argv[1:];s=open(p).read()
if a not in s: sys.exit(1)
open(p,'w').write(s.replace(a,b,1))" "$@"; }
# run_mutant <name> <test|build> <file> <old> <new> [<file> <old> <new>]...
# `build` means the mutant must stop the build with the version assertion's message; `test` means a test must fail.
run_mutant() {
  local name=$1 expect=$2; shift 2
  local ok=1
  while [ $# -gt 0 ]; do
    if [ ! -f "$1.orig" ]; then cp "$1" "$1.orig"; touched+=("$1"); fi
    apply "$1" "$2" "$3" || { echo "$name: PATTERN NOT FOUND in $1: $2"; ok=0; status=1; }
    shift 3
  done
  if [ $ok = 1 ]; then
    if ./scripts/build.sh >"$LOG-$name-build.log" 2>&1; then
      if [ "$expect" = build ]; then echo "$name: MISSED (it should not have built)"; status=1
      else
        cargo test -q -p card_margin --no-fail-fast >"$LOG-$name-test.log" 2>&1
        failed=$(grep -hE '^    [a-z_0-9]+$' "$LOG-$name-test.log" | sort -u | tr -d ' ' | tr '\n' ' ')
        if [ -n "$failed" ]; then echo "$name: CAUGHT by: $failed" | cut -c1-600
        else echo "$name: MISSED"; status=1; fi
      fi
    elif [ "$expect" = build ] && grep -q "$ASSERTION" "$LOG-$name-build.log"; then
      echo "$name: EXPECTED BUILD FAILURE: the version assertion"
    else
      echo "$name: UNEXPECTED BUILD FAILURE: $(grep -hE '^error' -A1 "$LOG-$name-build.log" | head -2 | tr '\n' ' ' | cut -c1-300)"; status=1
    fi
  fi
  restore
}

echo "clean build and suite first"
if ! ./scripts/build.sh >"$LOG-clean-build.log" 2>&1; then echo "CLEAN BUILD FAILED"; exit 1; fi
if ! cargo test -q -p card_margin >"$LOG-clean-test.log" 2>&1; then echo "CLEAN SUITE FAILED"; exit 1; fi
echo "clean suite passes"

VERSIONS="[VERSION_WITHOUT_FORFEIT, VERSION_WITH_FORFEIT];"
run_mutant list-loses-1 test $S/state.rs "$VERSIONS" "[VERSION_WITH_FORFEIT, VERSION_WITH_FORFEIT];"
run_mutant list-loses-2 build $S/state.rs "$VERSIONS" "[VERSION_WITHOUT_FORFEIT, VERSION_WITHOUT_FORFEIT];"
run_mutant loan-version-3 build $S/state.rs "pub const LOAN_VERSION: u8 = 3;" "pub const LOAN_VERSION: u8 = 4;"
run_mutant receipt-fix-reverted test $S/instructions/forfeit.rs \
  "if view.frozen || (view.amount > 0 && !claim_can_receive) {" "if view.frozen || !claim_can_receive {"
run_mutant version-check-removed test $S/instructions/forfeit.rs "VERSION_WITHOUT_FORFEIT => return err!(CardMarginError::ForfeitNeedsVersion3)," "VERSION_WITHOUT_FORFEIT => {}"
run_mutant opening-time-removed test $S/instructions/forfeit.rs "require!(now >= start, CardMarginError::ForfeitNotOpen);" ""
run_mutant opening-time-off-by-one test $S/instructions/forfeit.rs "require!(now >= start, CardMarginError::ForfeitNotOpen);" "require!(now > start, CardMarginError::ForfeitNotOpen);"
run_mutant forfeit-without-treasury-check test $S/instructions/forfeit.rs "a.config.treasury != Pubkey::default()," "true,"
run_mutant card-to-caller test $S/instructions/forfeit.rs "new_owner: &a.treasury," "new_owner: &a.caller,"
run_mutant treasury-unchecked test $S/instructions/forfeit.rs "#[account(address = config.treasury @ CardMarginError::WrongTreasury)]" ""
run_mutant forfeited-total-not-moved test $S/instructions/forfeit.rs ".checked_add(principal)" ".checked_add(0)"
run_mutant open-total-not-reduced test $S/instructions/forfeit.rs ".checked_sub(principal)" ".checked_sub(0)"
run_mutant player-rent-not-returned test $S/instructions/forfeit.rs "close = player," ""
run_mutant loan-number-check-removed test $S/instructions/forfeit.rs "loan.loan_number == expected_loan_number," "true,"
run_mutant treasury-can-be-reset test $S/instructions/set_treasury.rs "config.treasury == Pubkey::default()," "true,"
run_mutant draw-without-treasury test $S/instructions/draw.rs "config.treasury != Pubkey::default()," "true,"
run_mutant cap-ignores-forfeited test $S/instructions/draw.rs ".checked_add(config.forfeited_unpaid)" ".checked_add(0)"
run_mutant repay-without-transfer test $S/instructions/repay_forfeited.rs "    token::transfer_checked(" "    std::mem::drop((" \
  $S/instructions/repay_forfeited.rs "        a.usdc_mint.decimals,
    )?;" "        a.usdc_mint.decimals,
    ));"
run_mutant forfeit-accepts-version-2 test $S/instructions/forfeit.rs "VERSION_WITH_FORFEIT => {}" "VERSION_WITH_FORFEIT | 2 => {}"
run_mutant migrate-version-not-bumped test $S/instructions/migrate_config.rs "        version: CONFIG_VERSION," "        version: old.version,"
run_mutant repay-total-not-lowered test $S/instructions/repay_forfeited.rs ".checked_sub(amount)" ".checked_sub(0)"
run_mutant migrate-any-signer test $S/instructions/migrate_config.rs "    require_keys_eq!(
        old.admin,
        ctx.accounts.admin.key(),
        CardMarginError::NotAdmin
    );" ""
run_mutant migrate-in-place-version-bump test $S/instructions/migrate_config.rs "data[8..].fill(0);" "" \
  $S/instructions/migrate_config.rs "migrated.serialize(&mut &mut data[8..])?;" "data[8] = CONFIG_VERSION;"
run_mutant migrate-tail-not-zeroed test $S/instructions/migrate_config.rs "data[8..].fill(0);" "data[8..].fill(1);"
run_mutant fee-check-removed test $S/instructions/draw.rs "require!(fee <= max_fee, CardMarginError::FeeAboveMax);" ""
run_mutant min-deadline-removed test $S/instructions/draw.rs \
  "require!(deadline >= min_deadline, CardMarginError::DeadlineBelowMin);" ""
run_mutant forfeit-drawn-check-removed test $S/instructions/forfeit.rs "loan.state == LoanState::Drawn," "true,"
run_mutant draw-version-not-written test $S/instructions/draw.rs "loan.version = LOAN_VERSION;" "loan.version = loan.version;"
run_mutant forfeit-start-uses-min test $S/rules.rs ".max(standard_end)" ".min(standard_end)"
run_mutant forfeit-start-without-standard-window test $S/rules.rs ".checked_add(STANDARD_WINDOW_SECS)" ".checked_add(0)"
run_mutant receipt-closes-to-caller test $S/instructions/forfeit.rs "destination: a.player.to_account_info()," "destination: a.caller.to_account_info(),"
run_mutant forfeit-player-unchecked test $S/instructions/forfeit.rs "has_one = player," ""
run_mutant migrate-noop-admin-unchecked test $S/instructions/migrate_config.rs "current.admin," "ctx.accounts.admin.key(),"
run_mutant migrate-rent-not-topped-up test $S/instructions/migrate_config.rs "if missing > 0 {" "if false {"
run_mutant repay-to-the-admin test $S/instructions/repay_forfeited.rs "to: a.pool_token.to_account_info()," "to: a.admin_token.to_account_info(),"
run_mutant treasury-event-removed test $S/instructions/set_treasury.rs "emit!(TreasurySet { treasury });" ""
run_mutant repaid-event-removed test $S/instructions/repay_forfeited.rs "emit!(ForfeitedRepaid {
        amount,
        remaining: config.forfeited_unpaid,
    });" ""

echo "final rebuild of the restored sources"
restore
if ! ./scripts/build.sh >"$LOG-final-build.log" 2>&1; then echo "FINAL REBUILD FAILED"; status=1; fi
exit $status
