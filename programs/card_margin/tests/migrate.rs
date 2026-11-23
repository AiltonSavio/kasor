mod common;

use anchor_lang::Discriminator;
use card_margin::state::{Config, ConfigV1, Limits, CONFIG_V1_LEN};
use common::*;
use solana_sdk::{
    pubkey::Pubkey,
    signature::{Keypair, Signer},
};

/// The Config account exactly as the program of `main` wrote it: version 1, 257 bytes, the fields followed by zeros.
fn downgrade_to_version_1(w: &mut World, longest_loan_secs: Option<i64>) -> ConfigV1 {
    let current = config(w);
    let old = ConfigV1 {
        version: 1,
        bump: current.bump,
        pool_bump: current.pool_bump,
        paused: true,
        admin: current.admin,
        attestor: current.attestor,
        usdc_mint: current.usdc_mint,
        cc_program: current.cc_program,
        cc_policy: current.cc_policy,
        limits: Limits {
            longest_loan_secs,
            ..current.limits
        },
        outstanding_principal: 123 * USDC,
        funded: 456 * USDC,
        next_loan_number: 42,
    };
    let mut bytes = Config::DISCRIMINATOR.to_vec();
    anchor_lang::AnchorSerialize::serialize(&old, &mut bytes).unwrap();
    assert!(bytes.len() <= CONFIG_V1_LEN);
    bytes.resize(CONFIG_V1_LEN, 0);
    let mut account = w.h.svm.get_account(&config_address()).unwrap();
    account.data = bytes;
    account.lamports = w.h.svm.minimum_balance_for_rent_exemption(CONFIG_V1_LEN);
    w.h.svm.set_account(config_address(), account).unwrap();
    old
}

fn assert_preserved(w: &World, old: &ConfigV1) {
    let c = config(w);
    assert_eq!(c.version, 2);
    assert_eq!(
        (c.bump, c.pool_bump, c.paused, c.admin, c.attestor),
        (old.bump, old.pool_bump, old.paused, old.admin, old.attestor)
    );
    assert_eq!(
        (c.usdc_mint, c.cc_program, c.cc_policy),
        (old.usdc_mint, old.cc_program, old.cc_policy)
    );
    assert_eq!(c.limits, old.limits);
    assert_eq!(
        (c.outstanding_principal, c.funded, c.next_loan_number),
        (old.outstanding_principal, old.funded, old.next_loan_number)
    );
    assert_eq!(c.treasury, Pubkey::default());
    assert_eq!(c.forfeited_unpaid, 0);
}

#[test]
fn a_version_1_config_migrates_with_every_field_kept_whether_longest_loan_is_set_or_not() {
    for longest in [None, Some(7_200)] {
        let mut w = initialized();
        let old = downgrade_to_version_1(&mut w, longest);
        let ix = migrate_config_ix(&w.admin.pubkey());
        w.h.send(&w.admin, &[], &[ix])
            .unwrap_or_else(|e| panic!("{longest:?}: {e}"));
        assert_preserved(&w, &old);
        let account = w.h.svm.get_account(&config_address()).unwrap();
        assert_eq!(account.data.len(), 297);
        let mut encoded = Vec::new();
        anchor_lang::AccountSerialize::try_serialize(&config(&w), &mut encoded).unwrap();
        assert!(
            account.data[encoded.len()..].iter().all(|b| *b == 0),
            "{longest:?}: nothing of the old layout is left after the new fields"
        );
        assert_eq!(
            account.lamports,
            w.h.svm
                .minimum_balance_for_rent_exemption(account.data.len()),
            "the admin paid exactly the rent for the new size"
        );
    }
}

#[test]
fn between_the_upgrade_and_the_migration_only_migrate_config_works() {
    let mut w = initialized();
    downgrade_to_version_1(&mut w, None);
    let before = w.h.svm.get_account(&config_address()).unwrap().data;
    let ix = set_paused_ix(&w.admin.pubkey(), false);
    assert!(
        w.h.send(&w.admin, &[], &[ix]).is_err(),
        "set_paused on the old layout"
    );
    let treasury = Keypair::new();
    let ix = set_treasury_ix(&w.admin.pubkey(), &treasury.pubkey());
    assert!(
        w.h.send(&w.admin, &[&treasury], &[ix]).is_err(),
        "set_treasury on the old layout"
    );
    assert_eq!(w.h.svm.get_account(&config_address()).unwrap().data, before);
    let ix = migrate_config_ix(&w.admin.pubkey());
    w.h.send(&w.admin, &[], &[ix]).unwrap();
    let ix = set_treasury_ix(&w.admin.pubkey(), &treasury.pubkey());
    w.h.send(&w.admin, &[&treasury], &[ix]).unwrap();
    assert_eq!(config(&w).treasury, treasury.pubkey());
}

#[test]
fn migrating_twice_changes_nothing_and_keeps_the_treasury_and_the_forfeited_total() {
    let mut w = initialized();
    let old = downgrade_to_version_1(&mut w, Some(3_600));
    let admin = w.admin.pubkey();
    let ix = migrate_config_ix(&admin);
    w.h.send(&w.admin, &[], &[ix]).unwrap();
    let treasury = Keypair::new();
    let ix = set_treasury_ix(&admin, &treasury.pubkey());
    w.h.send(&w.admin, &[&treasury], &[ix]).unwrap();
    set_config(&mut w, |c| c.forfeited_unpaid = 77 * USDC);
    let before = w.h.svm.get_account(&config_address()).unwrap();
    let ix = migrate_config_ix(&admin);
    w.h.send(&w.admin, &[], &[ix]).unwrap();
    assert_eq!(w.h.svm.get_account(&config_address()).unwrap(), before);
    let c = config(&w);
    assert_eq!(
        (c.treasury, c.forfeited_unpaid),
        (treasury.pubkey(), 77 * USDC)
    );
    assert_eq!(c.limits, old.limits);
}

#[test]
fn only_the_admin_migrates_and_an_unknown_layout_is_refused() {
    let mut w = initialized();
    downgrade_to_version_1(&mut w, None);
    let (stranger, _) = stranger(&mut w, 0);
    let before = w.h.svm.get_account(&config_address()).unwrap().data;
    let ix = migrate_config_ix(&stranger.pubkey());
    let error = w.h.send(&stranger, &[], &[ix]).expect_err("not the admin");
    assert!(error.contains("NotAdmin"), "{error}");
    assert_eq!(w.h.svm.get_account(&config_address()).unwrap().data, before);

    for (what, len, version) in [
        ("version 1 at the wrong size", CONFIG_V1_LEN + 8, 1u8),
        ("version 2 at the wrong size", CONFIG_V1_LEN, 2),
        ("version 3", 297, 3),
        ("version 0", CONFIG_V1_LEN, 0),
    ] {
        let mut w = initialized();
        let mut account = w.h.svm.get_account(&config_address()).unwrap();
        account.data.resize(len, 0);
        account.data[8] = version;
        w.h.svm.set_account(config_address(), account).unwrap();
        let before = w.h.svm.get_account(&config_address()).unwrap().data;
        let ix = migrate_config_ix(&w.admin.pubkey());
        let error = w.h.send(&w.admin, &[], &[ix]).expect_err(what);
        assert!(error.contains("UnknownConfigLayout"), "{what}: {error}");
        assert_eq!(
            w.h.svm.get_account(&config_address()).unwrap().data,
            before,
            "{what}"
        );
    }
}

/// The serialized fields of a version 1 Config can end before the end of its allocation: that is why the new fields are
/// written after decoding, not appended at a fixed offset.
#[test]
fn the_new_fields_do_not_sit_at_a_fixed_offset_when_longest_loan_is_none() {
    let mut w = initialized();
    let none = downgrade_to_version_1(&mut w, None);
    let mut bytes = Config::DISCRIMINATOR.to_vec();
    anchor_lang::AnchorSerialize::serialize(&none, &mut bytes).unwrap();
    assert_eq!(
        bytes.len(),
        CONFIG_V1_LEN - 8,
        "None leaves eight bytes unused"
    );
    let some = ConfigV1 {
        limits: Limits {
            longest_loan_secs: Some(1),
            ..none.limits
        },
        ..none
    };
    let mut bytes = Config::DISCRIMINATOR.to_vec();
    anchor_lang::AnchorSerialize::serialize(&some, &mut bytes).unwrap();
    assert_eq!(bytes.len(), CONFIG_V1_LEN, "Some fills the allocation");
}

/// The Config account as it stands on devnet (read-only dump, 257 bytes, version 1), with only the admin key replaced by
/// the test's, because the real admin's key is not ours to sign with.
#[test]
fn the_real_devnet_config_migrates_with_every_field_kept() {
    let mut w = initialized();
    let mut account = read_account("devnet_config_v1");
    assert_eq!((account.data.len(), account.data[8]), (CONFIG_V1_LEN, 1));
    account.data[12..44].copy_from_slice(w.admin.pubkey().as_ref());
    let old: ConfigV1 =
        anchor_lang::AnchorDeserialize::deserialize(&mut &account.data[8..]).unwrap();
    w.h.svm.set_account(config_address(), account).unwrap();
    let ix = migrate_config_ix(&w.admin.pubkey());
    let logs = w.h.send_logs(&w.admin, &[], &[ix]).unwrap();
    for line in logs.iter().filter(|l| l.contains("consumed")) {
        println!("CU migrate_config (version 1 to 2): {line}");
    }
    assert_preserved_except_paused(&w, &old);
}

fn assert_preserved_except_paused(w: &World, old: &ConfigV1) {
    let c = config(w);
    assert_eq!(c.version, 2);
    assert_eq!(c.paused, old.paused);
    assert_eq!(c.limits, old.limits);
    assert_eq!(
        (c.bump, c.pool_bump, c.admin, c.attestor),
        (old.bump, old.pool_bump, old.admin, old.attestor)
    );
    assert_eq!(
        (c.usdc_mint, c.cc_program, c.cc_policy),
        (old.usdc_mint, old.cc_program, old.cc_policy)
    );
    assert_eq!(
        (c.outstanding_principal, c.funded, c.next_loan_number),
        (old.outstanding_principal, old.funded, old.next_loan_number)
    );
    assert_eq!((c.treasury, c.forfeited_unpaid), (Pubkey::default(), 0));
}

/// A Deposited Loan's Reclaim takes no Config, so it keeps working on a Config nobody has migrated yet.
#[test]
fn a_deposited_loans_reclaim_works_on_an_unmigrated_config() {
    let mut s = setup();
    downgrade_to_version_1(&mut s.w, None);
    let player = Keypair::from_bytes(&s.player.to_bytes()).unwrap();
    let ix = reclaim_ix(&player.pubkey(), &s.card, &s.collection, 1);
    s.w.h.send(&player, &[], &[ix]).unwrap();
    assert_eq!(s.w.h.card_owner(), player.pubkey());
}

/// A version 1 Config whose `longest_loan_secs` went from `Some` to `None` before the migration: the account's fields now
/// end eight bytes before its allocation's end and those eight bytes still hold stale data from the `Some`. Decoding and
/// rewriting drops them; reading the old bytes in place would take them for the Treasury. (The real devnet Config has
/// `Some`, so its dump does not exercise this case.)
#[test]
fn stale_bytes_after_a_longest_loan_that_went_from_some_to_none_are_not_read_as_the_treasury() {
    let mut w = initialized();
    let some = downgrade_to_version_1(&mut w, Some(7_200));
    let mut account = w.h.svm.get_account(&config_address()).unwrap();
    let stale = account.data.clone();
    let none = ConfigV1 {
        limits: Limits {
            longest_loan_secs: None,
            ..some.limits
        },
        ..some
    };
    let mut bytes = Config::DISCRIMINATOR.to_vec();
    anchor_lang::AnchorSerialize::serialize(&none, &mut bytes).unwrap();
    account.data = stale;
    account.data[..bytes.len()].copy_from_slice(&bytes);
    assert!(
        account.data[bytes.len()..].iter().any(|b| *b != 0),
        "the tail really holds stale bytes"
    );
    w.h.svm.set_account(config_address(), account).unwrap();
    let ix = migrate_config_ix(&w.admin.pubkey());
    w.h.send(&w.admin, &[], &[ix]).unwrap();
    assert_preserved(&w, &none);
}
