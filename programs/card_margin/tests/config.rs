mod common;

use anchor_lang::{AccountDeserialize, InstructionData, ToAccountMetas};
use anchor_spl::associated_token::get_associated_token_address;
use card_margin::{accounts, instruction, state::Config, state::Limits};
use common::*;
use solana_sdk::{
    instruction::Instruction,
    pubkey::Pubkey,
    signature::{Keypair, Signer},
    system_program,
};

const USDC: u64 = 1_000_000;

fn refused(result: Result<(), String>, reason: &str, what: &str) {
    let error = result.expect_err(what);
    assert!(
        error.contains(reason),
        "{what}: expected {reason}, got\n{error}"
    );
}

fn config_address() -> Pubkey {
    Pubkey::find_program_address(&[b"config"], &card_margin::ID).0
}

fn pool_authority() -> Pubkey {
    Pubkey::find_program_address(&[b"pool"], &card_margin::ID).0
}

fn pool_token() -> Pubkey {
    get_associated_token_address(&pool_authority(), &pk(USDC_MINT))
}

fn default_limits() -> Limits {
    Limits {
        max_draw_bps: 7_500,
        fee_bps: 100,
        min_draw: 10 * USDC,
        max_loan: 200 * USDC,
        max_outstanding: 1_000 * USDC,
        window_buffer_secs: 4 * 3_600,
        min_time_left_secs: 2 * 3_600,
        max_window_secs: 72 * 3_600,
        longest_loan_secs: None,
    }
}

fn initialize_ix(admin: &Pubkey, attestor: Pubkey, limits: Limits) -> Instruction {
    Instruction {
        program_id: card_margin::ID,
        accounts: accounts::Initialize {
            admin: *admin,
            program: card_margin::ID,
            program_data: program_data_address(),
            config: config_address(),
            pool_authority: pool_authority(),
            usdc_mint: pk(USDC_MINT),
            pool_token: pool_token(),
            cc_program: pk(CC_PROGRAM),
            cc_policy: pk(POLICY),
            token_program: anchor_spl::token::ID,
            associated_token_program: anchor_spl::associated_token::ID,
            system_program: system_program::id(),
        }
        .to_account_metas(None),
        data: instruction::Initialize { attestor, limits }.data(),
    }
}

fn update_config_ix(admin: &Pubkey, attestor: Pubkey, limits: Limits) -> Instruction {
    Instruction {
        program_id: card_margin::ID,
        accounts: accounts::UpdateConfig {
            admin: *admin,
            config: config_address(),
        }
        .to_account_metas(None),
        data: instruction::UpdateConfig { attestor, limits }.data(),
    }
}

fn set_paused_ix(admin: &Pubkey, paused: bool) -> Instruction {
    Instruction {
        program_id: card_margin::ID,
        accounts: accounts::SetPaused {
            admin: *admin,
            config: config_address(),
        }
        .to_account_metas(None),
        data: instruction::SetPaused { paused }.data(),
    }
}

fn fund_pool_ix(admin: &Pubkey, admin_token: &Pubkey, amount: u64) -> Instruction {
    Instruction {
        program_id: card_margin::ID,
        accounts: accounts::FundPool {
            admin: *admin,
            config: config_address(),
            admin_token: *admin_token,
            pool_token: pool_token(),
            usdc_mint: pk(USDC_MINT),
            token_program: anchor_spl::token::ID,
        }
        .to_account_metas(None),
        data: instruction::FundPool { amount }.data(),
    }
}

fn withdraw_pool_ix(admin: &Pubkey, admin_token: &Pubkey, amount: u64) -> Instruction {
    Instruction {
        program_id: card_margin::ID,
        accounts: accounts::WithdrawPool {
            admin: *admin,
            config: config_address(),
            pool_authority: pool_authority(),
            pool_token: pool_token(),
            admin_token: *admin_token,
            usdc_mint: pk(USDC_MINT),
            token_program: anchor_spl::token::ID,
        }
        .to_account_metas(None),
        data: instruction::WithdrawPool { amount }.data(),
    }
}

struct World {
    h: Harness,
    admin: Keypair,
    attestor: Pubkey,
    admin_token: Pubkey,
}

fn world() -> World {
    let admin = Keypair::new();
    let mut h = Harness::with_card_margin(&admin.pubkey());
    h.fund(&admin.pubkey(), 10_000_000_000);
    let admin_token = get_associated_token_address(&admin.pubkey(), &pk(USDC_MINT));
    set_token_account(
        &mut h.svm,
        &admin_token,
        &pk(USDC_MINT),
        &admin.pubkey(),
        500 * USDC,
    );
    World {
        h,
        admin,
        attestor: Pubkey::new_unique(),
        admin_token,
    }
}

fn initialized() -> World {
    let mut w = world();
    let ix = initialize_ix(&w.admin.pubkey(), w.attestor, default_limits());
    w.h.send(&w.admin, &[], &[ix]).unwrap();
    w
}

fn stranger(w: &mut World, usdc: u64) -> (Keypair, Pubkey) {
    let who = Keypair::new();
    w.h.fund(&who.pubkey(), 1_000_000_000);
    let token = get_associated_token_address(&who.pubkey(), &pk(USDC_MINT));
    set_token_account(&mut w.h.svm, &token, &pk(USDC_MINT), &who.pubkey(), usdc);
    (who, token)
}

fn config(w: &World) -> Config {
    let data = w.h.svm.get_account(&config_address()).unwrap().data;
    Config::try_deserialize(&mut data.as_slice()).unwrap()
}

fn config_bytes(w: &World) -> Vec<u8> {
    w.h.svm.get_account(&config_address()).unwrap().data
}

#[test]
fn initialize_records_every_setting_and_creates_the_pool_account() {
    let w = initialized();
    let c = config(&w);
    assert_eq!(c.admin, w.admin.pubkey());
    assert_eq!(c.attestor, w.attestor);
    assert_eq!(c.usdc_mint, pk(USDC_MINT));
    assert_eq!(c.cc_program, pk(CC_PROGRAM));
    assert_eq!(c.cc_policy, pk(POLICY));
    assert_eq!(c.limits, default_limits());
    assert!(!c.paused);
    assert_eq!(c.outstanding_principal, 0);
    assert_eq!(c.funded, 0);
    assert_eq!(c.next_loan_number, 1);
    let pool = w.h.svm.get_account(&pool_token()).unwrap();
    assert_eq!(&pool.data[0..32], pk(USDC_MINT).as_ref());
    assert_eq!(
        &pool.data[32..64],
        pool_authority().as_ref(),
        "the Pool authority owns the Pool's USDC account"
    );
    assert!(
        w.h.svm.get_account(&pool_authority()).is_none(),
        "the Pool authority holds no data"
    );
}

#[test]
fn initialize_refuses_anyone_but_the_upgrade_authority() {
    let mut w = world();
    let (who, _) = stranger(&mut w, 0);
    let ix = initialize_ix(&who.pubkey(), who.pubkey(), default_limits());
    refused(
        w.h.send(&who, &[], &[ix]),
        "NotUpgradeAuthority",
        "stranger initializes",
    );
    assert!(w.h.svm.get_account(&config_address()).is_none());

    let mut ix = initialize_ix(&w.admin.pubkey(), w.attestor, default_limits());
    let other = Pubkey::new_unique();
    ix.accounts
        .iter_mut()
        .find(|m| m.pubkey == program_data_address())
        .unwrap()
        .pubkey = other;
    assert!(
        w.h.send(&w.admin, &[], &[ix]).is_err(),
        "a ProgramData that is not the program's"
    );
    assert!(w.h.svm.get_account(&config_address()).is_none());
}

#[test]
fn initialize_runs_only_once() {
    let mut w = initialized();
    let ix = initialize_ix(&w.admin.pubkey(), Pubkey::new_unique(), default_limits());
    refused(
        w.h.send(&w.admin, &[], &[ix]),
        "already in use",
        "second initialize",
    );
    assert_eq!(config(&w).attestor, w.attestor);
}

#[test]
fn initialize_refuses_a_policy_that_cc_buyback_does_not_own() {
    let mut w = world();
    let mut ix = initialize_ix(&w.admin.pubkey(), w.attestor, default_limits());
    let wrong = Pubkey::new_unique();
    w.h.svm
        .set_account(
            wrong,
            solana_sdk::account::Account {
                lamports: 1_000_000,
                data: vec![0; 1932],
                owner: system_program::id(),
                executable: false,
                rent_epoch: 0,
            },
        )
        .unwrap();
    ix.accounts
        .iter_mut()
        .find(|m| m.pubkey == pk(POLICY))
        .unwrap()
        .pubkey = wrong;
    refused(
        w.h.send(&w.admin, &[], &[ix]),
        "PolicyNotOwnedByCcBuyback",
        "policy",
    );
    assert!(w.h.svm.get_account(&config_address()).is_none());
}

fn out_of_bounds() -> Vec<(&'static str, Limits)> {
    let d = default_limits;
    vec![
        (
            "share above 80%",
            Limits {
                max_draw_bps: 8_001,
                ..d()
            },
        ),
        (
            "share of zero",
            Limits {
                max_draw_bps: 0,
                ..d()
            },
        ),
        (
            "fee above 5%",
            Limits {
                fee_bps: 501,
                ..d()
            },
        ),
        ("smallest draw of zero", Limits { min_draw: 0, ..d() }),
        (
            "smallest draw above the largest loan",
            Limits {
                min_draw: 201 * USDC,
                ..d()
            },
        ),
        (
            "largest loan above the hard cap",
            Limits {
                max_loan: 501 * USDC,
                max_outstanding: 1_000 * USDC,
                ..d()
            },
        ),
        (
            "total below the largest loan",
            Limits {
                max_outstanding: 199 * USDC,
                ..d()
            },
        ),
        (
            "total above the hard cap",
            Limits {
                max_outstanding: 5_001 * USDC,
                ..d()
            },
        ),
        (
            "negative buffer",
            Limits {
                window_buffer_secs: -1,
                ..d()
            },
        ),
        (
            "negative least time left",
            Limits {
                min_time_left_secs: -1,
                ..d()
            },
        ),
        (
            "window end beyond 31 days",
            Limits {
                max_window_secs: 31 * 86_400 + 1,
                ..d()
            },
        ),
        (
            "window too short for a loan",
            Limits {
                max_window_secs: 6 * 3_600,
                ..d()
            },
        ),
        (
            "longest loan of zero",
            Limits {
                longest_loan_secs: Some(0),
                ..d()
            },
        ),
        (
            "longest loan beyond the window",
            Limits {
                longest_loan_secs: Some(73 * 3_600),
                ..d()
            },
        ),
    ]
}

#[test]
fn initialize_refuses_every_setting_outside_its_bounds() {
    for (name, limits) in out_of_bounds() {
        let mut w = world();
        let ix = initialize_ix(&w.admin.pubkey(), w.attestor, limits);
        refused(w.h.send(&w.admin, &[], &[ix]), "SettingOutOfBounds", name);
        assert!(w.h.svm.get_account(&config_address()).is_none(), "{name}");
    }
}

#[test]
fn update_config_changes_the_attestor_and_the_limits() {
    let mut w = initialized();
    let attestor = Pubkey::new_unique();
    let limits = Limits {
        max_draw_bps: 8_000,
        fee_bps: 250,
        longest_loan_secs: Some(900),
        max_window_secs: 31 * 86_400,
        ..default_limits()
    };
    let ix = update_config_ix(&w.admin.pubkey(), attestor, limits);
    w.h.send(&w.admin, &[], &[ix]).unwrap();
    let c = config(&w);
    assert_eq!(c.attestor, attestor);
    assert_eq!(c.limits, limits);
    assert_eq!(c.admin, w.admin.pubkey());
    assert_eq!(c.cc_policy, pk(POLICY));
}

#[test]
fn update_config_refuses_a_stranger() {
    let mut w = initialized();
    let before = config_bytes(&w);
    let (who, _) = stranger(&mut w, 0);
    let ix = update_config_ix(
        &who.pubkey(),
        who.pubkey(),
        Limits {
            fee_bps: 0,
            ..default_limits()
        },
    );
    refused(
        w.h.send(&who, &[], &[ix]),
        "ConstraintHasOne",
        "stranger updates config",
    );
    assert_eq!(config_bytes(&w), before);
}

#[test]
fn update_config_refuses_every_setting_outside_its_bounds() {
    for (name, limits) in out_of_bounds() {
        let mut w = initialized();
        let before = config_bytes(&w);
        let ix = update_config_ix(&w.admin.pubkey(), w.attestor, limits);
        refused(w.h.send(&w.admin, &[], &[ix]), "SettingOutOfBounds", name);
        assert_eq!(config_bytes(&w), before, "{name}");
    }
}

#[test]
fn set_paused_is_admin_only_and_reversible() {
    let mut w = initialized();
    let ix = set_paused_ix(&w.admin.pubkey(), true);
    w.h.send(&w.admin, &[], &[ix]).unwrap();
    assert!(config(&w).paused);
    let ix = set_paused_ix(&w.admin.pubkey(), false);
    w.h.send(&w.admin, &[], &[ix]).unwrap();
    assert!(!config(&w).paused);

    let before = config_bytes(&w);
    let (who, _) = stranger(&mut w, 0);
    let ix = set_paused_ix(&who.pubkey(), true);
    refused(
        w.h.send(&who, &[], &[ix]),
        "ConstraintHasOne",
        "stranger pauses",
    );
    assert_eq!(config_bytes(&w), before);
}

#[test]
fn fund_pool_moves_usdc_in_and_records_it() {
    let mut w = initialized();
    let ix = fund_pool_ix(&w.admin.pubkey(), &w.admin_token, 120 * USDC);
    w.h.send(&w.admin, &[], &[ix]).unwrap();
    assert_eq!(w.h.token_balance(&pool_token()), 120 * USDC);
    assert_eq!(w.h.token_balance(&w.admin_token), 380 * USDC);
    assert_eq!(config(&w).funded, 120 * USDC);
}

#[test]
fn fund_pool_refuses_a_stranger_zero_and_a_token_account_the_admin_does_not_own() {
    let mut w = initialized();
    let before = config_bytes(&w);
    let (who, who_token) = stranger(&mut w, 50 * USDC);
    let ix = fund_pool_ix(&who.pubkey(), &who_token, 10 * USDC);
    refused(
        w.h.send(&who, &[], &[ix]),
        "ConstraintHasOne",
        "stranger funds",
    );
    let ix = fund_pool_ix(&w.admin.pubkey(), &w.admin_token, 0);
    refused(w.h.send(&w.admin, &[], &[ix]), "ZeroAmount", "zero");
    let ix = fund_pool_ix(&w.admin.pubkey(), &who_token, 10 * USDC);
    refused(
        w.h.send(&w.admin, &[], &[ix]),
        "ConstraintTokenOwner",
        "someone else's token account",
    );
    assert_eq!(config_bytes(&w), before);
    assert_eq!(w.h.token_balance(&pool_token()), 0);
}

#[test]
fn withdraw_pool_pays_the_admin_and_lowers_the_record_without_going_below_zero() {
    let mut w = initialized();
    let ix = fund_pool_ix(&w.admin.pubkey(), &w.admin_token, 100 * USDC);
    w.h.send(&w.admin, &[], &[ix]).unwrap();
    let ix = withdraw_pool_ix(&w.admin.pubkey(), &w.admin_token, 40 * USDC);
    w.h.send(&w.admin, &[], &[ix]).unwrap();
    assert_eq!(w.h.token_balance(&pool_token()), 60 * USDC);
    assert_eq!(config(&w).funded, 60 * USDC);

    set_token_account(
        &mut w.h.svm,
        &pool_token(),
        &pk(USDC_MINT),
        &pool_authority(),
        90 * USDC,
    );
    let ix = withdraw_pool_ix(&w.admin.pubkey(), &w.admin_token, 90 * USDC);
    w.h.send(&w.admin, &[], &[ix]).unwrap();
    assert_eq!(
        config(&w).funded,
        0,
        "money earned beyond what the admin put in does not underflow the record"
    );
}

#[test]
fn withdraw_pool_refuses_a_stranger_zero_more_than_the_pool_holds_and_someone_elses_account() {
    let mut w = initialized();
    let ix = fund_pool_ix(&w.admin.pubkey(), &w.admin_token, 100 * USDC);
    w.h.send(&w.admin, &[], &[ix]).unwrap();
    let before = config_bytes(&w);
    let (who, who_token) = stranger(&mut w, 0);
    let ix = withdraw_pool_ix(&who.pubkey(), &who_token, 10 * USDC);
    refused(
        w.h.send(&who, &[], &[ix]),
        "ConstraintHasOne",
        "stranger withdraws",
    );
    let ix = withdraw_pool_ix(&w.admin.pubkey(), &w.admin_token, 0);
    refused(w.h.send(&w.admin, &[], &[ix]), "ZeroAmount", "zero");
    let ix = withdraw_pool_ix(&w.admin.pubkey(), &w.admin_token, 101 * USDC);
    refused(
        w.h.send(&w.admin, &[], &[ix]),
        "insufficient funds",
        "more than the pool holds",
    );
    let ix = withdraw_pool_ix(&w.admin.pubkey(), &who_token, 10 * USDC);
    refused(
        w.h.send(&w.admin, &[], &[ix]),
        "ConstraintTokenOwner",
        "destination the admin does not own",
    );
    assert_eq!(config_bytes(&w), before);
    assert_eq!(w.h.token_balance(&pool_token()), 100 * USDC);
}

#[test]
fn usdc_sent_to_the_pool_by_a_stranger_changes_neither_the_caps_nor_the_record() {
    let mut w = initialized();
    let ix = fund_pool_ix(&w.admin.pubkey(), &w.admin_token, 100 * USDC);
    w.h.send(&w.admin, &[], &[ix]).unwrap();
    let before = config_bytes(&w);
    let (who, who_token) = stranger(&mut w, 40 * USDC);
    let transfer = anchor_spl::token::spl_token::instruction::transfer(
        &anchor_spl::token::ID,
        &who_token,
        &pool_token(),
        &who.pubkey(),
        &[],
        40 * USDC,
    )
    .unwrap();
    w.h.send(&who, &[], &[transfer]).unwrap();
    assert_eq!(w.h.token_balance(&pool_token()), 140 * USDC);
    assert_eq!(
        config_bytes(&w),
        before,
        "Config is byte-for-byte unchanged"
    );
    let c = config(&w);
    assert_eq!(c.funded, 100 * USDC);
    assert_eq!(c.limits, default_limits());
    assert_eq!(c.outstanding_principal, 0);
}
