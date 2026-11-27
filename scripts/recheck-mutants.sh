#!/usr/bin/env bash
# Mutation check. Runs the whole clean ./scripts/test.sh first, then one mutant at a time, rebuilt and tested whole.
# ONE RUN AT A TIME on a machine, and nothing else may touch the tree while it runs.
# Exits non-zero when: the tree was not clean to start with or a `.orig` file is left over; the clean run fails; a mutant
# pattern does not match exactly once; a mutant is MISSED (the tests pass); a mutant makes the tests fail without naming
# a failing test; a build fails for any reason but the version assertion; the final rebuild fails; or the sources differ
# from what they were at the start. The sources are restored on exit, interruption included.
# `CHECK_ONLY=1 ./scripts/recheck-mutants.sh` only checks that every pattern matches exactly once.
# Every run prints how many mutants it selected and how many it completed (reached a verdict for), and exits non-zero
# when it selected none (an `ONLY` filter that matches nothing must not look like a pass) or completed fewer than it
# selected.
# Stale build output: cargo rebuilds a crate only when a source file is newer than its last build, and a tree copied with
# preserved modification times (rsync -a, git checkout) can carry sources older than the `target/` directory of an earlier
# commit, so a build could reuse a binary that does not contain the sources under test. Before the clean run every source
# under programs/ gets a fresh modification time and the built program files (card_margin.so, cc_stub.so and the IDL, by name;
# never the directory, which may hold a program keypair) are removed, so the clean run and the
# first mutant build from the files on disk. Each mutant file is touched when it is changed and when it is restored.
# A mutant is killed only when cargo prints `test result: FAILED` and names a test under `failures:`. The run stops at
# once if a backup, a restore or a snapshot fails, and compares every restored file with its starting hash. A full run
# needs EXPECTED_SOURCE_HASH, the output of ./scripts/source-hash.sh taken on the machine the commit lives on, and fails
# when this copy hashes differently, before the run, after the clean run and after the final rebuild.
set -uo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$PATH"
S=programs/card_margin/src
LOG=${TMPDIR:-/tmp}/recheck
status=0
selected=0
completed=0
touched=()
in_git() { git rev-parse --git-dir >/dev/null 2>&1; }
snapshot() { find programs -type f -not -path '*/target/*' | sort | xargs sha256sum | sha256sum; }
declare -A start_hash
stop() { echo "STOPPING: $*"; status=1; trap - EXIT; exit 1; }
restore() {
  for f in "${touched[@]+"${touched[@]}"}"; do
    [ -f "$f.orig" ] || stop "the backup of $f is missing"
    if [ -f "$f.orig" ]; then
      mv "$f.orig" "$f" || stop "restoring $f failed"
      touch "$f"
      [ "$(sha256sum "$f" | cut -d' ' -f1)" = "${start_hash[$f]}" ] || stop "$f differs from its starting hash after the restore"
    fi
  done
  touched=()
}
trap 'restore' EXIT
trap 'restore; exit 130' INT TERM
# Prints how many times <old> occurs in <file>.
occurrences() { python3 -c "import sys;print(open(sys.argv[1]).read().count(sys.argv[2]))" "$1" "$2"; }
apply() { python3 -c "import sys;p,a,b=sys.argv[1:];s=open(p).read()
if s.count(a)!=1: sys.exit(1)
open(p,'w').write(s.replace(a,b,1))" "$@"; }
# run_mutant <name> <test|build> <file> <old> <new> [<file> <old> <new>]...
# `build` means the build must fail with only the version assertion's error; `test` means a test must fail.
run_mutant() {
  local name=$1 expect=$2; shift 2
  # ONLY=<regex> runs just the mutants whose name matches, for checking new ones; the full run never sets it.
  if [ -n "${ONLY:-}" ] && ! [[ $name =~ $ONLY ]]; then return; fi
  selected=$((selected + 1))
  local ok=1
  if [ "${CHECK_ONLY:-}" = 1 ]; then
    while [ $# -gt 0 ]; do
      n=$(occurrences "$1" "$2")
      if [ "$n" != 1 ]; then echo "$name: PATTERN MATCHES $n TIMES in $1: $2"; status=1; fi
      shift 3
    done
    completed=$((completed + 1))
    return
  fi
  while [ $# -gt 0 ]; do
    if [ ! -f "$1.orig" ]; then
      start_hash[$1]=$(sha256sum "$1" | cut -d' ' -f1) || stop "hashing $1 failed"
      cp "$1" "$1.orig" || stop "backing up $1 failed"
      touched+=("$1")
    fi
    apply "$1" "$2" "$3" || { echo "$name: PATTERN DOES NOT MATCH EXACTLY ONCE in $1: $2"; ok=0; status=1; }
    touch "$1"
    shift 3
  done
  if [ $ok = 1 ]; then
    if ./scripts/build.sh >"$LOG-$name-build.log" 2>&1; then
      if [ "$expect" = build ]; then echo "$name: MISSED (it should not have built)"; status=1
      else
        cargo test -q -p card_margin --no-fail-fast >"$LOG-$name-test.log" 2>&1
        rc=$?
        # A name counts only when it is listed under a `failures:` heading, after cargo printed `test result: FAILED`.
        failed=$(awk '/^failures:$/{in_list=1; next} /^$/{in_list=0} in_list && /^    [a-z_0-9]+$/{gsub(/ /,""); print}' "$LOG-$name-test.log" | sort -u | tr '\n' ' ')
        if [ $rc -eq 0 ]; then echo "$name: MISSED"; status=1
        elif ! grep -q '^test result: FAILED' "$LOG-$name-test.log" || [ -z "$failed" ]; then
          echo "$name: UNNAMED FAILURE (exit $rc, no 'test result: FAILED' with a failing name; see $LOG-$name-test.log)"; status=1
        else echo "$name: CAUGHT by: $failed" | cut -c1-600; fi
      fi
    else
      errors=$(grep -E '^error' "$LOG-$name-build.log" | grep -v '^error: could not compile' | grep -v '^error: aborting' | wc -l)
      only=$(grep -cE '^error\[E0080\]: evaluation panicked: LOAN_VERSION is not in SUPPORTED_VERSIONS' "$LOG-$name-build.log")
      if [ "$expect" = build ] && [ "$errors" = 1 ] && [ "$only" = 1 ]; then
        echo "$name: EXPECTED BUILD FAILURE: the version assertion, and no other error"
      else
        echo "$name: UNEXPECTED BUILD FAILURE ($errors errors): $(grep -hE '^error' -A1 "$LOG-$name-build.log" | head -2 | tr '\n' ' ' | cut -c1-300)"; status=1
      fi
    fi
  fi
  [ $ok = 1 ] && completed=$((completed + 1))
  restore
}

if [ "${CHECK_ONLY:-}" != 1 ]; then
  [ -n "${EXPECTED_SOURCE_HASH:-}" ] || { echo "EXPECTED_SOURCE_HASH is required for a full run (./scripts/source-hash.sh on the laptop)"; exit 1; }
  here_hash=$(./scripts/source-hash.sh) || { echo "hashing the sources failed"; exit 1; }
  echo "source hash here: $here_hash"
  [ "$here_hash" = "$EXPECTED_SOURCE_HASH" ] || { echo "this copy is not the commit: source hash differs from EXPECTED_SOURCE_HASH"; exit 1; }
  if find programs -name '*.orig' | grep -q .; then echo "A .orig file is left over from a killed run; refusing to start"; exit 1; fi
  if in_git && [ -n "$(git status --porcelain -- programs/)" ]; then echo "programs/ has uncommitted changes; refusing to start"; exit 1; fi
  start_snapshot=$(snapshot) || stop "taking the starting snapshot failed"
  find programs -type f -not -path '*/target/*' -exec touch {} + || { echo "touching the sources failed"; exit 1; }
  rm -f target/deploy/card_margin.so target/deploy/cc_stub.so target/idl/card_margin.json || { echo "removing the old build output failed"; exit 1; }
  [ ! -e target/deploy/card_margin.so ] && [ ! -e target/deploy/cc_stub.so ] && [ ! -e target/idl/card_margin.json ] || { echo "old build output is still there"; exit 1; }
  echo "clean run first: ./scripts/test.sh"
  if ! ./scripts/test.sh >"$LOG-clean-test.log" 2>&1; then echo "CLEAN RUN FAILED (see $LOG-clean-test.log)"; exit 1; fi
  echo "clean run passes"
  # The build and the tests can rewrite a file of the hashed set (cargo rewrites a stale Cargo.lock): hash again.
  after_clean=$(./scripts/source-hash.sh) || { echo "hashing the sources after the clean run failed"; exit 1; }
  [ "$after_clean" = "$EXPECTED_SOURCE_HASH" ] || { echo "the clean run changed the sources: source hash $after_clean differs from EXPECTED_SOURCE_HASH"; exit 1; }
fi

# Not here, on purpose: removing the explicit `amount <= forfeited_unpaid` check in repay_forfeited is an equivalent mutant.
# The later `checked_sub` fails with the same error and the whole transaction, transfer included, rolls back.
VERSIONS="[VERSION_WITHOUT_FORFEIT, VERSION_WITH_FORFEIT];"
run_mutant list-loses-1 test $S/state.rs "$VERSIONS" "[VERSION_WITH_FORFEIT, VERSION_WITH_FORFEIT];"
run_mutant current-version-missing-from-list build $S/state.rs "$VERSIONS" "[VERSION_WITHOUT_FORFEIT, VERSION_WITHOUT_FORFEIT];"
run_mutant current-version-raised-past-the-list build $S/state.rs "pub const LOAN_VERSION: u8 = 3;" "pub const LOAN_VERSION: u8 = 4;"
run_mutant receipt-fix-reverted test $S/engine.rs \
  "if view.frozen || (view.amount > 0 && !claim_can_receive) {" "if view.frozen || !claim_can_receive {"
run_mutant version-check-removed test $S/engine.rs "VERSION_WITHOUT_FORFEIT => return err!(CardMarginError::ForfeitNeedsVersion3)," "VERSION_WITHOUT_FORFEIT => {}"
run_mutant opening-time-removed test $S/engine.rs "require!(now >= start, CardMarginError::ForfeitNotOpen);" ""
run_mutant opening-time-off-by-one test $S/engine.rs "require!(now >= start, CardMarginError::ForfeitNotOpen);" "require!(now > start, CardMarginError::ForfeitNotOpen);"
run_mutant forfeit-without-treasury-check test $S/engine.rs "config.treasury != Pubkey::default(),
        CardMarginError::TreasuryNotSet
    );
    let start" "true,
        CardMarginError::TreasuryNotSet
    );
    let start"
run_mutant card-to-caller test $S/instructions/forfeit.rs "new_owner: &a.treasury," "new_owner: &a.caller,"
run_mutant treasury-unchecked test $S/instructions/forfeit.rs "#[account(address = config.treasury @ CardMarginError::WrongTreasury)]" ""
run_mutant forfeited-total-not-moved test $S/engine.rs ".checked_add(loan.principal)" ".checked_add(0)"
run_mutant open-total-not-reduced test $S/engine.rs ".checked_sub(loan.principal)
        .ok_or(CardMarginError::PayoutMismatch)?;
    config.forfeited_unpaid = config" ".checked_sub(0)
        .ok_or(CardMarginError::PayoutMismatch)?;
    config.forfeited_unpaid = config"
run_mutant player-rent-not-returned test $S/instructions/forfeit.rs "close = player," ""
run_mutant loan-number-check-removed test $S/engine.rs "pub fn check_forfeit(config: &Config, loan: &Loan, expected_loan_number: u64) -> Result<()> {
    require!(
        loan.loan_number == expected_loan_number," "pub fn check_forfeit(config: &Config, loan: &Loan, expected_loan_number: u64) -> Result<()> {
    require!(
        true,"
run_mutant treasury-can-be-reset test $S/instructions/set_treasury.rs "config.treasury == Pubkey::default()," "true,"
run_mutant draw-without-treasury test $S/engine.rs "config.treasury != Pubkey::default(),
        CardMarginError::TreasuryNotSet
    );
    require!(
        loan.state == LoanState::Deposited," "true,
        CardMarginError::TreasuryNotSet
    );
    require!(
        loan.state == LoanState::Deposited,"
run_mutant cap-ignores-forfeited test $S/engine.rs ".checked_add(config.forfeited_unpaid)" ".checked_add(0)"
run_mutant repay-without-transfer test $S/instructions/repay_forfeited.rs "    token::transfer_checked(" "    std::mem::drop((" \
  $S/instructions/repay_forfeited.rs "        a.usdc_mint.decimals,
    )?;" "        a.usdc_mint.decimals,
    ));"
run_mutant forfeit-accepts-version-2 test $S/engine.rs "VERSION_WITH_FORFEIT => {}" "VERSION_WITH_FORFEIT | 2 => {}"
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
run_mutant fee-check-removed test $S/engine.rs "require!(fee <= request.max_fee, CardMarginError::FeeAboveMax);" ""
run_mutant min-deadline-removed test $S/engine.rs \
  "require!(
        deadline >= request.min_deadline,
        CardMarginError::DeadlineBelowMin
    );" ""
run_mutant forfeit-drawn-check-removed test $S/engine.rs "loan.state == LoanState::Drawn,
        CardMarginError::LoanNotDrawn
    );
    match loan.version" "true,
        CardMarginError::LoanNotDrawn
    );
    match loan.version"
run_mutant draw-version-not-written test $S/engine.rs "loan.version = LOAN_VERSION;
    loan.state = LoanState::Drawn;" "loan.version = loan.version;
    loan.state = LoanState::Drawn;"
run_mutant forfeit-start-uses-min test $S/rules.rs ".max(standard_end)" ".min(standard_end)"
run_mutant forfeit-start-without-standard-window test $S/rules.rs ".checked_add(STANDARD_WINDOW_SECS)" ".checked_add(0)"
run_mutant receipt-closes-to-the-player test $S/engine.rs "destination: p.caller.clone(),
            authority: p.custody.clone(),
        },
        &[seeds],
    ))?;
    Ok((view.amount, view.amount))" "destination: p.claim_token.clone(),
            authority: p.custody.clone(),
        },
        &[seeds],
    ))?;
    Ok((view.amount, view.amount))"
run_mutant forfeit-player-unchecked test $S/instructions/forfeit.rs "has_one = player," ""
run_mutant migrate-noop-admin-unchecked test $S/instructions/migrate_config.rs "current.admin," "ctx.accounts.admin.key(),"
run_mutant migrate-rent-not-topped-up test $S/instructions/migrate_config.rs "if missing > 0 {" "if false {"
run_mutant repay-to-the-admin test $S/instructions/repay_forfeited.rs "to: a.pool_token.to_account_info()," "to: a.admin_token.to_account_info(),"
run_mutant treasury-event-removed test $S/instructions/set_treasury.rs "emit!(TreasurySet { treasury });" ""
run_mutant repaid-event-removed test $S/instructions/repay_forfeited.rs "emit!(ForfeitedRepaid {
        amount,
        remaining: config.forfeited_unpaid,
    });" ""
run_mutant repay-expected-total-ignored test $S/instructions/repay_forfeited.rs "ctx.accounts.config.forfeited_unpaid == expected_unpaid," "true,"
run_mutant draw-standard-check-removed test $S/instructions/draw.rs "engine::require_standard(&a.loan, STANDARD_CORE)?;" ""
run_mutant reclaim-standard-check-removed test $S/instructions/reclaim.rs "engine::require_standard(&ctx.accounts.loan, STANDARD_CORE)?;" ""
run_mutant settle-standard-check-removed test $S/instructions/settle.rs "engine::require_standard(&a.loan, STANDARD_CORE)?;" ""
run_mutant forfeit-standard-check-removed test $S/instructions/forfeit.rs "engine::require_standard(&a.loan, STANDARD_CORE)?;" ""
run_mutant pnft-collection-check-removed test $S/pnft_asset.rs "facts.collection == Some((true, COLLECTOR_CRYPT_PNFT_COLLECTION))," "true,"
run_mutant pnft-collection-verified-flag-ignored test $S/pnft_asset.rs "facts.collection == Some((true, COLLECTOR_CRYPT_PNFT_COLLECTION))," "facts.collection.map(|c| c.1) == Some(COLLECTOR_CRYPT_PNFT_COLLECTION),"
run_mutant pnft-rule-set-allow-list-removed test $S/pnft_asset.rs "facts.rule_set.is_none() || facts.rule_set == Some(FOUNDATION_RULE_SET)," "true,"
run_mutant pnft-rule-set-passed-unchecked test $S/pnft_asset.rs "passed.map(|account| account.key()) == facts.rule_set," "true,"
run_mutant pnft-token-standard-unchecked test $S/pnft_asset.rs "facts.token_standard == Some(TOKEN_STANDARD_PROGRAMMABLE_NFT)," "true,"
run_mutant pnft-metadata-mint-unchecked test $S/pnft_asset.rs "require_keys_eq!(facts.mint, mint.key(), CardMarginError::WrongPnftAccount);" ""
run_mutant pnft-metadata-address-unchecked test $S/pnft_asset.rs "        metadata.key(),
        metadata_address(&mint.key()),
        CardMarginError::WrongPnftAccount
    );
    require_keys_eq!(
        *metadata.owner,
        TOKEN_METADATA,
        CardMarginError::WrongPnftAccount
    );
    let facts" "        metadata.key(),
        metadata.key(),
        CardMarginError::WrongPnftAccount
    );
    require_keys_eq!(
        *metadata.owner,
        TOKEN_METADATA,
        CardMarginError::WrongPnftAccount
    );
    let facts"
run_mutant pnft-freeze-authority-unchecked test $S/pnft_asset.rs "if coption(&data, 46).flatten() != Some(edition.key()) {" "if false {"
run_mutant pnft-supply-unchecked test $S/pnft_asset.rs "if supply != 1 || data[44] != 0 {" "if false {"
run_mutant pnft-amount-unchecked test $S/pnft_asset.rs "facts.mint == *mint && facts.owner == *owner && facts.amount == 1," "facts.mint == *mint && facts.owner == *owner,"
run_mutant pnft-holder-delegate-unchecked test $S/pnft_asset.rs "!facts.has_delegate && !facts.has_close_authority,
        CardMarginError::PnftEncumbered" "true,
        CardMarginError::PnftEncumbered"
run_mutant pnft-record-state-unchecked test $S/pnft_asset.rs "    facts.state == TOKEN_STATE_UNLOCKED
        && facts.delegate.is_none()" "    facts.delegate.is_none()"
run_mutant pnft-destination-delegate-unchecked test $S/pnft_asset.rs "            && !facts.has_delegate
            && !facts.has_close_authority,
        wrong," "            && !facts.has_close_authority,
        wrong,"
run_mutant pnft-destination-owner-unchecked test $S/pnft_asset.rs "facts.mint == *mint
            && facts.owner == *owner
            && !facts.has_delegate" "facts.mint == *mint
            && !facts.has_delegate"
run_mutant pnft-policy-rent-offset-is-the-signer test $S/quote.rs "pub const POLICY_RENT_DESTINATION_OFFSET: usize = 1_676;" "pub const POLICY_RENT_DESTINATION_OFFSET: usize = 72;"
run_mutant pnft-policy-rent-offset-is-104 test $S/quote.rs "pub const POLICY_RENT_DESTINATION_OFFSET: usize = 1_676;" "pub const POLICY_RENT_DESTINATION_OFFSET: usize = 104;"
run_mutant pnft-rent-destination-unchecked test $S/instructions/settle_pnft.rs "        a.rent_destination.key(),
        CardMarginError::WrongRentDestination" "        policy_rent_destination(&a.cc_policy, &a.config.cc_program)?,
        CardMarginError::WrongRentDestination"
run_mutant pnft-settle-closes-to-the-caller test $S/instructions/settle_pnft.rs "        &a.custody_token,
        &a.rent_destination," "        &a.custody_token,
        &a.caller,"
run_mutant pnft-forfeit-closes-to-the-player test $S/instructions/forfeit_pnft.rs "        &a.custody_token,
        &a.caller,
        &a.custody," "        &a.custody_token,
        &a.player,
        &a.custody,"
run_mutant pnft-reclaim-closes-to-the-player test $S/instructions/reclaim_pnft.rs "        &a.custody_token,
        &a.payer,
        &a.custody," "        &a.custody_token,
        &a.player,
        &a.custody,"
run_mutant pnft-reclaim-payer-is-the-player test $S/instructions/reclaim_pnft.rs "        payer: &a.payer," "        payer: &a.player,"
run_mutant pnft-settle-payer-is-the-caller test $S/instructions/settle_pnft.rs "        payer: &a.payer," "        payer: &a.caller,"
run_mutant pnft-draw-standard-check-removed test $S/instructions/draw_pnft.rs "engine::require_standard(&a.loan, STANDARD_PNFT)?;" ""
run_mutant pnft-reclaim-standard-check-removed test $S/instructions/reclaim_pnft.rs "engine::require_standard(&ctx.accounts.loan, STANDARD_PNFT)?;" ""
run_mutant pnft-settle-standard-check-removed test $S/instructions/settle_pnft.rs "engine::require_standard(&a.loan, STANDARD_PNFT)?;" ""
run_mutant pnft-forfeit-standard-check-removed test $S/instructions/forfeit_pnft.rs "engine::require_standard(&a.loan, STANDARD_PNFT)?;" ""
run_mutant pnft-draw-custody-hold-unchecked test $S/instructions/draw_pnft.rs "    require_held_by(
        &a.custody_token,
        &a.card.key(),
        &a.custody.key(),
        CardMarginError::PnftNotInCustody,
    )?;" ""
run_mutant pnft-deposit-collection-unchecked test $S/instructions/deposit_pnft.rs "    require_collector_crypt_collection(&facts)?;" ""
run_mutant pnft-deposit-player-hold-unchecked test $S/instructions/deposit_pnft.rs "    require_held_by(
        &a.player_token,
        &mint,
        &a.player.key(),
        CardMarginError::PnftNotHeldByPlayer,
    )?;" ""
run_mutant pnft-deposit-record-unchecked test $S/instructions/deposit_pnft.rs "    require_clean_record(&a.player_record, &mint, &a.player_token.key())?;" ""
run_mutant pnft-deposit-post-check-removed test $S/instructions/deposit_pnft.rs "    require_held_by(
        &a.custody_token,
        &mint,
        &custody.key(),
        CardMarginError::PnftNotInCustody,
    )?;" ""
run_mutant pnft-reclaim-destination-unchecked test $S/instructions/reclaim_pnft.rs "        require_usable_destination(
            &a.player_token,
            &a.player_record,
            &a.card.key(),
            &a.player.key(),
            CardMarginError::WrongDestinationToken,
        )?;" ""
run_mutant pnft-forfeit-treasury-token-unchecked test $S/instructions/forfeit_pnft.rs "    require_usable_destination(
        &a.treasury_token,
        &a.treasury_record,
        &mint,
        &a.treasury.key(),
        CardMarginError::WrongTreasuryToken,
    )?;" ""
run_mutant pnft-settle-destination-unchecked test $S/instructions/settle_pnft.rs "    require_usable_destination(
        &a.destination_token,
        &a.destination_record,
        &mint,
        &a.destination_owner.key(),
        CardMarginError::WrongDestinationToken,
    )?;" ""
run_mutant pnft-settle-rule-set-passed-removed test $S/instructions/settle_pnft.rs "    require_exit_rule_set(named, rule_set.as_ref())?;" ""
run_mutant pnft-forfeit-rule-set-passed-removed test $S/instructions/forfeit_pnft.rs "    require_exit_rule_set(named, rule_set.as_ref())?;" ""
run_mutant pnft-reclaim-rule-set-passed-removed test $S/instructions/reclaim_pnft.rs "        require_exit_rule_set(named, rule_set.as_ref())?;" ""
run_mutant pnft-draw-rule-set-allow-removed test $S/instructions/draw_pnft.rs "    require_allowed_rule_set(&facts)?;" ""
run_mutant pnft-deposit-rule-set-allow-removed test $S/instructions/deposit_pnft.rs "    require_allowed_rule_set(&facts)?;" ""
run_mutant pnft-exit-none-accepts-an-account test $S/pnft_asset.rs "NamedRuleSet::None => passed.is_none()," "NamedRuleSet::None => true,"
run_mutant pnft-exit-named-account-unchecked test $S/pnft_asset.rs "NamedRuleSet::Some(key) => passed == Some(key)," "NamedRuleSet::Some(_) => true,"
run_mutant pnft-exit-unknown-shape-refused test $S/pnft_asset.rs "NamedRuleSet::Unknown => true," "NamedRuleSet::Unknown => false,"
run_mutant pnft-exit-metadata-address-unchecked test $S/pnft_asset.rs "        metadata.key(),
        metadata_address(&mint.key()),
        CardMarginError::WrongPnftAccount
    );
    require_keys_eq!(
        *metadata.owner,
        TOKEN_METADATA,
        CardMarginError::WrongPnftAccount
    );
    Ok(decode_named_rule_set" "        metadata.key(),
        metadata.key(),
        CardMarginError::WrongPnftAccount
    );
    require_keys_eq!(
        *metadata.owner,
        TOKEN_METADATA,
        CardMarginError::WrongPnftAccount
    );
    Ok(decode_named_rule_set"
run_mutant pnft-reclaim-plain-wallet-unchecked test $S/instructions/reclaim_pnft.rs "    require_plain_wallet(&ctx.accounts.payer)?;" ""
run_mutant pnft-settle-plain-wallet-unchecked test $S/instructions/settle_pnft.rs "    require_plain_wallet(&a.payer)?;" ""
run_mutant pnft-forfeit-plain-wallet-unchecked test $S/instructions/forfeit_pnft.rs "    require_plain_wallet(&a.caller)?;" ""
run_mutant pnft-settle-receipt-payer-is-the-caller test $S/instructions/settle_pnft.rs "        receipt_payer: a.payer.to_account_info()," "        receipt_payer: a.caller.to_account_info(),"
run_mutant pnft-settle-receipt-refund-is-the-caller test $S/instructions/settle_pnft.rs "        receipt_refund: a.payer.to_account_info()," "        receipt_refund: a.caller.to_account_info(),"
run_mutant pnft-draw-custody-record-unchecked test $S/instructions/draw_pnft.rs "    require_clean_record(&a.custody_record, &a.card.key(), &a.custody_token.key())?;" ""
run_mutant pnft-deposit-custody-record-unchecked test $S/instructions/deposit_pnft.rs "    require_clean_record(&a.custody_record, &mint, &a.custody_token.key())?;" ""
run_mutant pnft-metadata-utf8-unchecked test $S/pnft_asset.rs "        std::str::from_utf8(self.take(len)?).ok().map(|_| ())" "        self.take(len).map(|_| ())"
run_mutant pnft-creator-flag-unchecked test $S/pnft_asset.rs "            r.flag()?; // verified" "            r.u8()?; // verified"
run_mutant pnft-settle-memo-bound-removed test $S/instructions/settle_pnft.rs "        quote.memo.len() <= PNFT_SETTLE_MEMO_MAX_LEN," "        true,"
run_mutant pnft-settle-memo-bound-off-by-one test $S/quote.rs "pub const PNFT_SETTLE_MEMO_MAX_LEN: usize = 100;" "pub const PNFT_SETTLE_MEMO_MAX_LEN: usize = 101;"
run_mutant pnft-transfer-owner-flagged-signer test $S/pnft_asset.rs "            meta(k.token_owner, false, false)," "            meta(k.token_owner, false, true),"
run_mutant pnft-transfer-payer-not-writable test $S/pnft_asset.rs "            meta(k.payer, true, true)," "            meta(k.payer, false, true),"
run_mutant pnft-mint-owner-unchecked test $S/pnft_asset.rs "    require_keys_eq!(*mint.owner, token::ID, CardMarginError::WrongPnftAccount);
    {
        let data = mint.try_borrow_data()?;" "    {
        let data = mint.try_borrow_data()?;"
run_mutant pnft-mint-initialized-unchecked test $S/pnft_asset.rs "if data.len() != MINT_LEN || data[45] != 1 {" "if data.len() != MINT_LEN {"
run_mutant pnft-mint-decimals-unchecked test $S/pnft_asset.rs "        if supply != 1 || data[44] != 0 {" "        if supply != 1 {"
run_mutant pnft-mint-length-unchecked test $S/pnft_asset.rs "if data.len() != MINT_LEN || data[45] != 1 {" "if data.len() < MINT_LEN || data[45] != 1 {"
run_mutant pnft-edition-address-unchecked test $S/pnft_asset.rs "        edition.key(),
        edition_address(&mint.key())," "        edition.key(),
        edition.key(),"
run_mutant pnft-edition-owner-unchecked test $S/pnft_asset.rs "    require_keys_eq!(
        *edition.owner,
        TOKEN_METADATA,
        CardMarginError::WrongPnftAccount
    );
" ""
run_mutant pnft-edition-key-unchecked test $S/pnft_asset.rs "    if edition.try_borrow_data()?.first() != Some(&KEY_MASTER_EDITION_V2) {" "    if false {"
run_mutant pnft-record-address-unchecked test $S/pnft_asset.rs "        record.key(),
        token_record_address(mint, token)," "        record.key(),
        record.key(),"
run_mutant pnft-record-owner-unchecked test $S/pnft_asset.rs "    require_keys_eq!(
        *record.owner,
        TOKEN_METADATA,
        CardMarginError::WrongPnftAccount
    );
    let facts = decode_token_record" "    let facts = decode_token_record"
run_mutant pnft-record-locked-transfer-unchecked test $S/pnft_asset.rs "        && facts.delegate_role.is_none()
        && facts.locked_transfer.is_none()
}" "        && facts.delegate_role.is_none()
}"
run_mutant pnft-record-47-refused test $S/pnft_asset.rs "    if data.len() != TOKEN_RECORD_LEN && data.len() != TOKEN_RECORD_LEN_WITHOUT_LOCKED_TRANSFER {" "    if data.len() != TOKEN_RECORD_LEN {"
run_mutant pnft-held-associated-address-unchecked test $S/pnft_asset.rs "        token.key(),
        get_associated_token_address(owner, mint),
        CardMarginError::WrongPnftAccount" "        token.key(),
        token.key(),
        CardMarginError::WrongPnftAccount"
run_mutant pnft-destination-record-state-unchecked test $S/pnft_asset.rs "        ensure(is_clean_record(&record_facts), wrong)?;" "        ensure(
            record_facts.delegate.is_none()
                && record_facts.delegate_role.is_none()
                && record_facts.locked_transfer.is_none(),
            wrong,
        )?;"
run_mutant pnft-destination-record-delegate-unchecked test $S/pnft_asset.rs "        ensure(is_clean_record(&record_facts), wrong)?;" "        ensure(
            record_facts.state == TOKEN_STATE_UNLOCKED
                && record_facts.delegate_role.is_none()
                && record_facts.locked_transfer.is_none(),
            wrong,
        )?;"
run_mutant pnft-settle-close-removed test $S/instructions/settle_pnft.rs "    close_custody_token(
        &a.token_program,
        &a.custody_token,
        &a.rent_destination,
        &a.custody,
        seeds,
    )?;" ""
run_mutant pnft-reclaim-close-removed test $S/instructions/reclaim_pnft.rs "    close_custody_token(
        &a.token_program,
        &a.custody_token,
        &a.payer,
        &a.custody,
        seeds,
    )?;" ""
run_mutant pnft-forfeit-close-removed test $S/instructions/forfeit_pnft.rs "    close_custody_token(
        &a.token_program,
        &a.custody_token,
        &a.caller,
        &a.custody,
        seeds,
    )?;" ""
run_mutant pnft-deposit-payer-is-the-custody test $S/instructions/deposit_pnft.rs "        payer: &player," "        payer: &custody,"
run_mutant pnft-clean-record-ignores-the-delegate-role test $S/pnft_asset.rs "        && facts.delegate_role.is_none()
" ""
run_mutant pnft-player-record-ignores-the-delegate-role test $S/pnft_asset.rs "    require!(is_clean_record(&facts), CardMarginError::PnftEncumbered);" "    require!(
        facts.state == TOKEN_STATE_UNLOCKED
            && facts.delegate.is_none()
            && facts.locked_transfer.is_none(),
        CardMarginError::PnftEncumbered
    );"
run_mutant pnft-destination-record-ignores-the-delegate-role test $S/pnft_asset.rs "        ensure(is_clean_record(&record_facts), wrong)?;" "        ensure(
            record_facts.state == TOKEN_STATE_UNLOCKED
                && record_facts.delegate.is_none()
                && record_facts.locked_transfer.is_none(),
            wrong,
        )?;"
run_mutant pnft-clean-record-ignores-the-delegate-address test $S/pnft_asset.rs "        && facts.delegate.is_none()
        && facts.delegate_role.is_none()" "        && facts.delegate_role.is_none()"
run_mutant pnft-player-record-state-unchecked test $S/pnft_asset.rs "    require!(is_clean_record(&facts), CardMarginError::PnftEncumbered);" "    require!(
        facts.delegate.is_none()
            && facts.delegate_role.is_none()
            && facts.locked_transfer.is_none(),
        CardMarginError::PnftEncumbered
    );"
run_mutant pnft-player-record-delegate-unchecked test $S/pnft_asset.rs "    require!(is_clean_record(&facts), CardMarginError::PnftEncumbered);" "    require!(
        facts.state == TOKEN_STATE_UNLOCKED
            && facts.delegate_role.is_none()
            && facts.locked_transfer.is_none(),
        CardMarginError::PnftEncumbered
    );"
run_mutant pnft-player-record-locked-transfer-unchecked test $S/pnft_asset.rs "    require!(is_clean_record(&facts), CardMarginError::PnftEncumbered);" "    require!(
        facts.state == TOKEN_STATE_UNLOCKED
            && facts.delegate.is_none()
            && facts.delegate_role.is_none(),
        CardMarginError::PnftEncumbered
    );"
run_mutant pnft-deposit-player-plain-wallet-unchecked test $S/instructions/deposit_pnft.rs "    require_plain_wallet(&a.player)?;
" ""
run_mutant pnft-settle-stranger-payer-unchecked test $S/instructions/settle_pnft.rs "    if a.caller.key() != a.loan.player {
        require_keys_eq!(
            a.payer.key(),
            a.caller.key(),
            CardMarginError::PayerNotCaller
        );
    }
" ""
run_mutant pnft-draw-claim-payer-unchecked test $S/instructions/draw_pnft.rs "    if a.claim_token.data_is_empty() {
        require_plain_wallet(&a.player)?;
    }
" ""
run_mutant pnft-draw-memo-bound-removed test $S/instructions/draw_pnft.rs "    require!(
        quote.memo.len() <= PNFT_SETTLE_MEMO_MAX_LEN,
        CardMarginError::MemoTooLong
    );
" ""
run_mutant pnft-plain-wallet-data-unchecked test $S/pnft_asset.rs "        && !account.executable
        && account.data_is_empty()
}" "        && !account.executable
}"
run_mutant pnft-exit-token-standard-width-assumed test $S/pnft_asset.rs "    if r.some()? && r.u8()? > MAX_TOKEN_STANDARD {
        return None;
    }
" "    if r.some()? {
        r.u8()?;
    }
"
run_mutant pnft-exit-use-method-width-assumed test $S/pnft_asset.rs "        if r.u8()? > MAX_USE_METHOD {
            return None;
        }
        r.take(16)?; // remaining and total
    }
    if r.some()? {
        let variant = r.u8()?;
        if variant > 1 {
            return None;
        }
        r.take(8)?;
    }
    if !r.some()? {" "        r.take(17)?; // use method, remaining and total
    }
    if r.some()? {
        let variant = r.u8()?;
        if variant > 1 {
            return None;
        }
        r.take(8)?;
    }
    if !r.some()? {"

summary() {
  echo "mutants selected: $selected, completed: $completed"
  if [ "$selected" = 0 ]; then echo "NO MUTANT WAS SELECTED (does ONLY='${ONLY:-}' match a name?)"; status=1; fi
  if [ "$completed" != "$selected" ]; then echo "only $completed of $selected selected mutants completed"; status=1; fi
}
if [ "${CHECK_ONLY:-}" = 1 ]; then
  summary
  [ $status = 0 ] && echo "every pattern matches exactly once"
  exit $status
fi
summary
echo "final rebuild of the restored sources"
restore
if ! ./scripts/build.sh >"$LOG-final-build.log" 2>&1; then echo "FINAL REBUILD FAILED"; status=1; fi
if in_git; then
  git diff --quiet -- programs/ || { echo "programs/ differs from the commit after the run"; status=1; }
fi
final_hash=$(./scripts/source-hash.sh) || { echo "hashing the sources after the final rebuild failed"; status=1; }
[ "${final_hash:-}" = "$EXPECTED_SOURCE_HASH" ] || { echo "after the final rebuild the source hash differs from EXPECTED_SOURCE_HASH"; status=1; }
end_snapshot=$(snapshot) || stop "taking the final snapshot failed"
[ "$end_snapshot" = "$start_snapshot" ] || { echo "the sources differ from what they were at the start"; status=1; }
exit $status
