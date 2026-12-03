//! Kasor guided-simulation flows (`lending.v1`).
//!
//! Runs the full Core Card lending lifecycle on the real `kasor.so`,
//! real `cc_buyback.so`, and real `mpl_core.so` in LiteSVM:
//!   0. initialize at the launch limits: 90% share (`max_draw_bps` 9000), 1% fee, $35 largest Loan, $100 cap
//!   1. set_treasury + fund_pool (100 USDC, the launch Pool)
//!   2. deposit_card (Player transfers Collector Crypt Core Card to Custody)
//!   3. draw at the full share: 90% of a $38 Buyback Price = 34.20 USDC (under the $35 cap); 1% fee = 0.342 USDC;
//!      debt = 34.542 USDC
//!   4. negative control #1: stranger settle BEFORE deadline must reject (`OnlyPlayerBeforeDeadline`, 6039)
//!   5. negative control #2: stranger forfeit BEFORE forfeit_start must reject (`ForfeitNotOpen`, 6058)
//!   6. warp to `deadline`:
//!      - negative control #3: stranger settle strictly below floor (`floor - 1` when `drop == 0`,
//!        or the dropped quote price when `drop > 0`) must reject (`PriceBelowFloor`, 6041) in every run
//!      - at drop = 0 (positive control): settles at the Floor ($38), pool recovers debt, surplus -> Claim
//!   7. if open, warp to `recovery_at` (`window_end - 1h`) and attempt permissionless recovery `settle`
//!      - at drop 100..=900 bps ($37.62..$34.58 >= $34.542 debt): settles, pool stays 100% whole
//!      - at drop >= 1000 bps ($34.20..$32.30 < $34.542 debt): rejects (`PriceBelowDebt`, 6040)
//!   8. exit:
//!      - if settled via buyback: Player calls `claim` to withdraw settlement surplus
//!      - if buyback dropped below debt: warp to `forfeit_start` (10 days) and stranger calls `forfeit`,
//!        moving Card to Treasury and recording `forfeited_unpaid = 34.20 USDC` against the Pool cap.

use std::path::{Path, PathBuf};
use std::str::FromStr;

use riptide_sim::anyhow::{anyhow, Result};
use riptide_sim::solana_account::Account;
use riptide_sim::solana_sdk::{
    hash::hashv,
    instruction::{AccountMeta, Instruction},
    pubkey::Pubkey,
    signature::{Keypair, Signer},
};
use riptide_sim::spl::{spl_token_account_data, token_program_id};
use riptide_sim::{TxOutcome, World};

use crate::types::{
    claim, deposit_card, draw, forfeit, fund_pool, initialize, set_treasury, settle,
    ClaimInstructionAccounts, ClaimInstructionData, DepositCardInstructionAccounts,
    DepositCardInstructionData, DrawInstructionAccounts, DrawInstructionData,
    ForfeitInstructionAccounts, ForfeitInstructionData, FundPoolInstructionAccounts,
    FundPoolInstructionData, InitializeInstructionAccounts, InitializeInstructionData, Limits,
    QuoteArgs, SetTreasuryInstructionAccounts, SetTreasuryInstructionData,
    SettleInstructionAccounts, SettleInstructionData,
};
use crate::Simulation;

// ---------------------------------------------------------------------------
// Deterministic protocol & fixture addresses.
// ---------------------------------------------------------------------------
pub const USDC: u64 = 1_000_000;
// Launch settings (ticket 16): a $100 Pool, a $100 cap, a $35 largest Loan, a 90% share and a 1% fee.
pub const INITIAL_POOL_FUND: u64 = 100 * USDC;
pub const MAX_OUTSTANDING: u64 = 100 * USDC;
pub const MAX_LOAN: u64 = 35 * USDC;
pub const MAX_DRAW_BPS: u16 = 9_000;
pub const FEE_BPS: u16 = 100;
// The largest Buyback Price whose full 90% share stays under the $35 cap, in whole dollars, so the Loan is drawn at
// the share and not at the cap.
pub const OPENING_QUOTE_PRICE: u64 = 38 * USDC;
pub const PRINCIPAL: u64 = OPENING_QUOTE_PRICE * MAX_DRAW_BPS as u64 / 10_000; // 34.20 USDC
pub const EXPECTED_FEE: u64 = PRINCIPAL * FEE_BPS as u64 / 10_000; // 0.342 USDC
pub const EXPECTED_DEBT: u64 = PRINCIPAL + EXPECTED_FEE; // 34.542 USDC
const _: () = assert!(
    PRINCIPAL <= MAX_LOAN && PRINCIPAL <= MAX_OUTSTANDING && MAX_OUTSTANDING <= INITIAL_POOL_FUND
);

// Exact Anchor error codes from packages/sdk/idl/kasor.json & programs/kasor/src/errors.rs.
pub const ERR_ONLY_PLAYER_BEFORE_DEADLINE: u32 = 6039;
pub const ERR_PRICE_BELOW_DEBT: u32 = 6040;
pub const ERR_PRICE_BELOW_FLOOR: u32 = 6041;
pub const ERR_FORFEIT_NOT_OPEN: u32 = 6058;

/// Resolve `target/deploy/kasor.so` relative to this crate's manifest directory
/// (`.riptide/sim` -> `../../target/deploy/kasor.so`) without hardcoded checkout paths.
pub fn kasor_so_path() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../target/deploy/kasor.so")
}

fn assert_anchor_error(outcome: &TxOutcome, code: u32, name: &str, label: &str) -> Result<()> {
    if outcome.ok {
        return Err(anyhow!(
            "negative control `{label}` unexpectedly succeeded; expected Anchor error {name} ({code})"
        ));
    }
    let expected_custom = format!("Custom({code})");
    let err_matches = outcome
        .error
        .as_deref()
        .is_some_and(|e| e.contains(&expected_custom));
    let expected_log = format!("Error Code: {name}. Error Number: {code}.");
    let log_matches = outcome.logs.iter().any(|l| l.contains(&expected_log));
    if !err_matches || !log_matches {
        return Err(anyhow!(
            "negative control `{label}` failed with unexpected error: expected Anchor error {name} ({code}), got error={:?}, logs={:?}",
            outcome.error,
            outcome.logs
        ));
    }
    Ok(())
}

const BASE_TS: i64 = 1_795_000_000;
const HOUR: i64 = 3_600;
const WINDOW_SECS: i64 = 72 * HOUR;
const WINDOW_BUFFER_SECS: i64 = 4 * HOUR;
const RECOVERY_SECS: i64 = HOUR;
const GRACE_SECS: i64 = 7 * 24 * HOUR;
const LOAN_VERSION: u8 = 3;

const CC_PROGRAM: &str = "CcBuyM7sDhedBGLZxivBvgZVdqzrQAG66KYHgnTTEpLF";
const CORE_PROGRAM: &str = "CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d";
const POLICY: &str = "6UjEiB4XzrFmxxfzchy95Vygaeo11uvstBYJTqDTbHjq";
const COLLECTION: &str = "CCryptUfeFSZ3Fgc9FLeKrhLVAP67FSqi1GuVoj9CRac";
const CARD: &str = "G4ZGEWM4VQHczEQ6Ce3QMVvvUW6maED16nLjCct4E5vD";
const LANE_TREASURY: &str = "9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq";
const USDC_MINT: &str = "Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr";
const RENT_VAULT: &str = "HypwMQDGznHy2h3mTwkTAViCnT11TxAFti1dpWeV4Vyk";
const MEMO_PROGRAM: &str = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
const DESTINATION_OWNER: &str = "Lowovruwau5pKnA7yhGj3JiE5moXTsn7mGG6dU53S2z";
const ED25519_PROGRAM: &str = "Ed25519SigVerify111111111111111111111111111";
const BPF_LOADER_UPGRADEABLE: &str = "BPFLoaderUpgradeab1e11111111111111111111111";
const SYSTEM_PROGRAM: &str = "11111111111111111111111111111111";
const ATA_PROGRAM: &str = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
const SYSVAR_INSTRUCTIONS: &str = "Sysvar1nstructions1111111111111111111111111";

const POLICY_SIGNER_OFFSET: usize = 72;
const SPL_AMOUNT_OFFSET: usize = 64;

fn pk(s: &str) -> Pubkey {
    Pubkey::from_str(s).expect("valid pubkey literal")
}

fn meta(pubkey: Pubkey, is_signer: bool, is_writable: bool) -> AccountMeta {
    AccountMeta {
        pubkey,
        is_signer,
        is_writable,
    }
}

fn ata(owner: &Pubkey, mint: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(
        &[owner.as_ref(), token_program_id().as_ref(), mint.as_ref()],
        &pk(ATA_PROGRAM),
    )
    .0
}

#[derive(Default)]
pub struct Scenario {
    pub phase: usize,
    pub program_id: Pubkey,
    pub admin: Pubkey,
    pub admin_token: Pubkey,
    pub attestor: Pubkey,
    pub treasury: Pubkey,
    pub player: Pubkey,
    pub player_token: Pubkey,
    pub stranger: Pubkey,
    pub quote_signer: Pubkey,
    pub config: Pubkey,
    pub pool_authority: Pubkey,
    pub pool_token: Pubkey,
    pub card: Pubkey,
    pub collection: Pubkey,
    pub loan: Pubkey,
    pub custody: Pubkey,
    pub custody_token: Pubkey,
    pub claim_authority: Pubkey,
    pub claim_token: Pubkey,

    pub buyback_price_drop_bps: u64,
    pub settled_price: u64,
    pub now: i64,
    pub window_end: i64,
    pub deadline: i64,
    pub recovery_at: i64,
    pub forfeit_start: i64,
    pub next_quote_id: u64,

    // Observed on-chain outcomes for invariants.rs
    pub initialized: bool,
    pub treasury_set: bool,
    pub pool_funded: bool,
    pub deposited: bool,
    pub drawn: bool,
    pub early_settle_rejected: bool,
    pub early_forfeit_rejected: bool,
    pub floor_guard_held: bool,
    pub below_debt_rejected: bool,
    pub settled_via_buyback: bool,
    pub claimed_surplus: bool,
    pub forfeited: bool,
    pub claim_payout: u64,
}

fn make_upgradeable(
    world: &mut World,
    program_id: Pubkey,
    upgrade_authority: &Pubkey,
) -> Result<()> {
    let so_path = kasor_so_path();
    let elf = std::fs::read(&so_path)?;
    let loader = pk(BPF_LOADER_UPGRADEABLE);
    let (program_data, _) = Pubkey::find_program_address(&[program_id.as_ref()], &loader);

    let mut program_bytes = vec![2u8, 0, 0, 0];
    program_bytes.extend_from_slice(program_data.as_ref());

    let mut data_bytes = vec![3u8, 0, 0, 0];
    data_bytes.extend_from_slice(&0u64.to_le_bytes());
    data_bytes.push(1);
    data_bytes.extend_from_slice(upgrade_authority.as_ref());
    data_bytes.extend_from_slice(&elf);

    world.set_account(
        program_data,
        Account {
            lamports: 1_000_000_000,
            data: data_bytes,
            owner: loader,
            executable: false,
            rent_epoch: 0,
        },
    )?;
    world.set_account(
        program_id,
        Account {
            lamports: 1_000_000_000,
            data: program_bytes,
            owner: loader,
            executable: true,
            rent_epoch: 0,
        },
    )?;
    Ok(())
}

fn set_token_account(
    world: &mut World,
    address: Pubkey,
    mint: Pubkey,
    owner: Pubkey,
    amount: u64,
) -> Result<()> {
    let data = spl_token_account_data(mint, owner, amount);
    world.set_account(
        address,
        Account {
            lamports: 2_039_280,
            data,
            owner: token_program_id(),
            executable: false,
            rent_epoch: 0,
        },
    )
}

fn deterministic_keypair(world: &mut World) -> Keypair {
    world.rng().random_keypair()
}

fn quote_digest(
    seller: &Pubkey,
    asset: &Pubkey,
    destination: &Pubkey,
    price: u64,
    expires_at: i64,
    quote_id: u64,
    memo: &str,
) -> [u8; 32] {
    hashv(&[
        b"cc-buyback-quote-v2",
        pk(CC_PROGRAM).as_ref(),
        seller.as_ref(),
        asset.as_ref(),
        destination.as_ref(),
        pk(USDC_MINT).as_ref(),
        &price.to_le_bytes(),
        &expires_at.to_le_bytes(),
        &quote_id.to_le_bytes(),
        memo.as_bytes(),
    ])
    .to_bytes()
}

fn ed25519_instruction(signer: &Pubkey, signature: &[u8], message: &[u8; 32]) -> Instruction {
    let mut data = vec![1u8, 0];
    for field in [48u16, u16::MAX, 16, u16::MAX, 112, 32, u16::MAX] {
        data.extend_from_slice(&field.to_le_bytes());
    }
    data.extend_from_slice(&signer.to_bytes());
    data.extend_from_slice(signature);
    data.extend_from_slice(message);
    Instruction {
        program_id: pk(ED25519_PROGRAM),
        accounts: vec![],
        data,
    }
}

fn sign_quote(
    sim: &mut Simulation,
    price: u64,
    label: &str,
) -> Result<(QuoteArgs, Instruction, Pubkey)> {
    let qid = sim.scenario.next_quote_id;
    sim.scenario.next_quote_id += 1;
    let expires_at = sim.scenario.now + 600;
    let memo = format!("riptide-{label}-{qid}:buyback");
    let destination_owner = pk(DESTINATION_OWNER);
    let digest = quote_digest(
        &sim.scenario.custody,
        &sim.scenario.card,
        &destination_owner,
        price,
        expires_at,
        qid,
        &memo,
    );
    let marker = Pubkey::find_program_address(&[b"quote", &digest], &pk(CC_PROGRAM)).0;
    let signer_pk = sim.scenario.quote_signer;
    let sig_bytes: [u8; 64] = sim
        .world
        .keypair(&signer_pk)
        .ok_or_else(|| anyhow!("missing quote_signer keypair"))?
        .sign_message(&digest)
        .as_ref()
        .try_into()
        .map_err(|_| anyhow!("invalid ed25519 signature length"))?;
    let ed_ix = ed25519_instruction(&signer_pk, &sig_bytes, &digest);
    Ok((
        QuoteArgs {
            price,
            expires_at,
            quote_id: qid,
            destination_owner,
            memo,
        },
        ed_ix,
        marker,
    ))
}

pub fn init(sim: &mut Simulation) -> Result<()> {
    let program_id = sim.world.program_id();
    let drop_bps = sim
        .world
        .sweep_value("buyback_price_drop_bps")
        .unwrap_or(0.0) as u64;
    sim.world
        .record_parameter("buyback_price_drop_bps", drop_bps as f64);

    let admin_kp = deterministic_keypair(&mut sim.world);
    let attestor_kp = deterministic_keypair(&mut sim.world);
    let treasury_kp = deterministic_keypair(&mut sim.world);
    let player_kp = deterministic_keypair(&mut sim.world);
    let stranger_kp = deterministic_keypair(&mut sim.world);
    let quote_signer_kp = deterministic_keypair(&mut sim.world);

    let admin = sim.world.register_keypair(admin_kp);
    let attestor = sim.world.register_keypair(attestor_kp);
    let treasury = sim.world.register_keypair(treasury_kp);
    let player = sim.world.register_keypair(player_kp);
    let stranger = sim.world.register_keypair(stranger_kp);
    let quote_signer = sim.world.register_keypair(quote_signer_kp);

    for kp in [admin, attestor, treasury, player, stranger] {
        sim.world.airdrop(&kp, 1_000_000_000)?;
    }

    // Install upgradeable ProgramData so `initialize` passes upgrade-authority check.
    make_upgradeable(&mut sim.world, program_id, &admin)?;

    // Patch cc_buyback policy signer (offset 72) to our deterministic quote signer.
    sim.world.mutate_account(&pk(POLICY), |acc| {
        acc.data[POLICY_SIGNER_OFFSET..POLICY_SIGNER_OFFSET + 32]
            .copy_from_slice(&quote_signer.to_bytes());
    })?;

    // Patch Core card owner (offset 1..33) to our borrower `player`.
    let card = pk(CARD);
    sim.world.mutate_account(&card, |acc| {
        acc.data[1..33].copy_from_slice(&player.to_bytes());
    })?;

    let usdc_mint = pk(USDC_MINT);
    let admin_token = ata(&admin, &usdc_mint);
    let player_token = ata(&player, &usdc_mint);
    set_token_account(&mut sim.world, admin_token, usdc_mint, admin, 1_000 * USDC)?;
    set_token_account(&mut sim.world, player_token, usdc_mint, player, 0)?;

    let (config, _) = Pubkey::find_program_address(&[b"config"], &program_id);
    let (pool_authority, _) = Pubkey::find_program_address(&[b"pool"], &program_id);
    let pool_token = ata(&pool_authority, &usdc_mint);
    let (loan, _) = Pubkey::find_program_address(&[b"loan", card.as_ref()], &program_id);
    let (custody, _) = Pubkey::find_program_address(&[b"custody", card.as_ref()], &program_id);
    let custody_token = ata(&custody, &usdc_mint);
    let (claim_authority, _) =
        Pubkey::find_program_address(&[b"claim", player.as_ref()], &program_id);
    let claim_token = ata(&claim_authority, &usdc_mint);

    sim.accounts.config.insert("config", config);
    sim.accounts
        .pool_authority
        .insert("pool_authority", pool_authority);
    sim.accounts.pool_token.insert("pool_token", pool_token);
    sim.accounts.loan.insert("loan", loan);
    sim.accounts.custody.insert("custody", custody);

    sim.world.warp_to_timestamp(BASE_TS);

    let settled_price = ((OPENING_QUOTE_PRICE as u128)
        * (10_000u128.saturating_sub(drop_bps as u128))
        / 10_000u128)
        .max(1) as u64;
    let window_end = BASE_TS + WINDOW_SECS;
    let deadline = window_end - WINDOW_BUFFER_SECS;
    let recovery_at = window_end - RECOVERY_SECS;
    let forfeit_start = window_end + GRACE_SECS;

    sim.scenario = Scenario {
        phase: 0,
        program_id,
        admin,
        admin_token,
        attestor,
        treasury,
        player,
        player_token,
        stranger,
        quote_signer,
        config,
        pool_authority,
        pool_token,
        card,
        collection: pk(COLLECTION),
        loan,
        custody,
        custody_token,
        claim_authority,
        claim_token,
        buyback_price_drop_bps: drop_bps,
        settled_price,
        now: BASE_TS,
        window_end,
        deadline,
        recovery_at,
        forfeit_start,
        next_quote_id: 1,
        ..Scenario::default()
    };

    Ok(())
}

fn send_settle(
    sim: &mut Simulation,
    price: u64,
    label: &str,
    expect_error: bool,
) -> Result<TxOutcome> {
    let (quote, ed_ix, marker) = sign_quote(sim, price, label)?;
    let s = &sim.scenario;
    let ix = settle(s.program_id)
        .args(SettleInstructionData {
            expected_loan_number: 1,
            quote,
        })
        .accounts(SettleInstructionAccounts {
            caller: meta(s.stranger, true, true),
            config: meta(s.config, false, true),
            loan: meta(s.loan, false, true),
            player: meta(s.player, false, true),
            custody: meta(s.custody, false, false),
            card: meta(s.card, false, true),
            collection: meta(s.collection, false, true),
            custody_token: meta(s.custody_token, false, true),
            pool_token: meta(s.pool_token, false, true),
            // Option<AccountInfo> = None for stranger settle -> program_id
            player_destination: meta(s.program_id, false, false),
            claim_token: meta(s.claim_token, false, true),
            usdc_mint: meta(pk(USDC_MINT), false, false),
            cc_policy: meta(pk(POLICY), false, false),
            destination_owner: meta(pk(DESTINATION_OWNER), false, false),
            treasury_token: meta(pk(LANE_TREASURY), false, true),
            quote_marker: meta(marker, false, true),
            rent_vault: meta(pk(RENT_VAULT), false, true),
            instructions: meta(pk(SYSVAR_INSTRUCTIONS), false, false),
            memo_program: meta(pk(MEMO_PROGRAM), false, false),
            cc_program: meta(pk(CC_PROGRAM), false, false),
            core_program: meta(pk(CORE_PROGRAM), false, false),
            token_program: meta(token_program_id(), false, false),
            associated_token_program: meta(pk(ATA_PROGRAM), false, false),
            system_program: meta(pk(SYSTEM_PROGRAM), false, false),
        })
        .instruction();
    let stranger = s.stranger;
    let tx = sim
        .world
        .transaction()
        .label(label)
        .instruction(ed_ix)
        .instruction(ix)
        .signer(stranger);
    let outcome = if expect_error {
        tx.expect_error().send()?
    } else {
        tx.expect_success().send()?
    };
    Ok(outcome)
}

pub fn guided_flow(sim: &mut Simulation) -> Result<()> {
    let phase = sim.scenario.phase;
    sim.scenario.phase += 1;

    if phase > 0 {
        sim.world.expire_blockhash();
    }

    match phase {
        0 => {
            // Initialize Config + Pool.
            let s = &sim.scenario;
            let (program_data, _) =
                Pubkey::find_program_address(&[s.program_id.as_ref()], &pk(BPF_LOADER_UPGRADEABLE));
            let ix = initialize(s.program_id)
                .args(InitializeInstructionData {
                    attestor: s.attestor,
                    limits: Limits {
                        max_draw_bps: MAX_DRAW_BPS,
                        fee_bps: FEE_BPS,
                        min_draw: 10 * USDC,
                        max_loan: MAX_LOAN,
                        max_outstanding: MAX_OUTSTANDING,
                        window_buffer_secs: WINDOW_BUFFER_SECS,
                        min_time_left_secs: 2 * HOUR,
                        max_window_secs: WINDOW_SECS,
                        longest_loan_secs: None,
                    },
                })
                .accounts(InitializeInstructionAccounts {
                    admin: meta(s.admin, true, true),
                    program: meta(s.program_id, false, false),
                    program_data: meta(program_data, false, false),
                    config: meta(s.config, false, true),
                    pool_authority: meta(s.pool_authority, false, false),
                    usdc_mint: meta(pk(USDC_MINT), false, false),
                    pool_token: meta(s.pool_token, false, true),
                    cc_program: meta(pk(CC_PROGRAM), false, false),
                    cc_policy: meta(pk(POLICY), false, false),
                    token_program: meta(token_program_id(), false, false),
                    associated_token_program: meta(pk(ATA_PROGRAM), false, false),
                    system_program: meta(pk(SYSTEM_PROGRAM), false, false),
                })
                .instruction();
            let admin = s.admin;
            let out = sim
                .world
                .transaction()
                .label("initialize")
                .instruction(ix)
                .signer(admin)
                .record_outcome()
                .send()?;
            sim.scenario.initialized = out.ok;
        }
        1 => {
            // Set Treasury and fund the Pool with the launch's 100 USDC.
            let s = &sim.scenario;
            let set_t = set_treasury(s.program_id)
                .args(SetTreasuryInstructionData {})
                .accounts(SetTreasuryInstructionAccounts {
                    admin: meta(s.admin, true, false),
                    treasury: meta(s.treasury, true, false),
                    config: meta(s.config, false, true),
                })
                .instruction();
            let (admin, treasury) = (s.admin, s.treasury);
            let out1 = sim
                .world
                .transaction()
                .label("set_treasury")
                .instruction(set_t)
                .signer(admin)
                .signer(treasury)
                .record_outcome()
                .send()?;
            sim.scenario.treasury_set = out1.ok;

            let s = &sim.scenario;
            let fund = fund_pool(s.program_id)
                .args(FundPoolInstructionData {
                    amount: INITIAL_POOL_FUND,
                })
                .accounts(FundPoolInstructionAccounts {
                    admin: meta(s.admin, true, false),
                    config: meta(s.config, false, true),
                    admin_token: meta(s.admin_token, false, true),
                    pool_token: meta(s.pool_token, false, true),
                    usdc_mint: meta(pk(USDC_MINT), false, false),
                    token_program: meta(token_program_id(), false, false),
                })
                .instruction();
            let out2 = sim
                .world
                .transaction()
                .label("fund_pool")
                .instruction(fund)
                .signer(admin)
                .record_outcome()
                .send()?;
            sim.scenario.pool_funded = out2.ok;
        }
        2 => {
            // Player deposits Core Card into Custody.
            let s = &sim.scenario;
            let ix = deposit_card(s.program_id)
                .args(DepositCardInstructionData {})
                .accounts(DepositCardInstructionAccounts {
                    player: meta(s.player, true, true),
                    config: meta(s.config, false, true),
                    loan: meta(s.loan, false, true),
                    card: meta(s.card, false, true),
                    collection: meta(s.collection, false, true),
                    custody: meta(s.custody, false, false),
                    core_program: meta(pk(CORE_PROGRAM), false, false),
                    system_program: meta(pk(SYSTEM_PROGRAM), false, false),
                })
                .instruction();
            let player = s.player;
            let out = sim
                .world
                .transaction()
                .label("deposit_card")
                .instruction(ix)
                .signer(player)
                .record_outcome()
                .send()?;
            sim.scenario.deposited = out.ok;
        }
        3 => {
            // Player draws 34.20 USDC (the full 90% share) against the $38 opening Buyback Price.
            let (quote, ed_ix, _) = sign_quote(sim, OPENING_QUOTE_PRICE, "draw")?;
            let s = &sim.scenario;
            let ix = draw(s.program_id)
                .args(DrawInstructionData {
                    expected_loan_number: 1,
                    terms_version: LOAN_VERSION,
                    max_fee: u64::MAX,
                    min_deadline: i64::MIN,
                    principal: PRINCIPAL,
                    quote,
                    window_end: s.window_end,
                    ed25519_ix_index: 0,
                })
                .accounts(DrawInstructionAccounts {
                    player: meta(s.player, true, true),
                    attestor: meta(s.attestor, true, false),
                    config: meta(s.config, false, true),
                    pool_authority: meta(s.pool_authority, false, false),
                    pool_token: meta(s.pool_token, false, true),
                    loan: meta(s.loan, false, true),
                    custody: meta(s.custody, false, false),
                    card: meta(s.card, false, false),
                    collection: meta(s.collection, false, false),
                    cc_policy: meta(pk(POLICY), false, false),
                    usdc_mint: meta(pk(USDC_MINT), false, false),
                    player_token: meta(s.player_token, false, true),
                    claim_authority: meta(s.claim_authority, false, false),
                    claim_token: meta(s.claim_token, false, true),
                    instructions: meta(pk(SYSVAR_INSTRUCTIONS), false, false),
                    token_program: meta(token_program_id(), false, false),
                    associated_token_program: meta(pk(ATA_PROGRAM), false, false),
                    system_program: meta(pk(SYSTEM_PROGRAM), false, false),
                })
                .instruction();
            let (player, attestor) = (s.player, s.attestor);
            let out = sim
                .world
                .transaction()
                .label("draw")
                .instruction(ed_ix)
                .instruction(ix)
                .signer(player)
                .signer(attestor)
                .record_outcome()
                .send()?;
            sim.scenario.drawn = out.ok;
        }
        4 => {
            // Negative control #1: stranger settle BEFORE deadline must reject with OnlyPlayerBeforeDeadline (6039).
            let out = send_settle(sim, OPENING_QUOTE_PRICE, "early_settle_negctrl", true)?;
            assert_anchor_error(
                &out,
                ERR_ONLY_PLAYER_BEFORE_DEADLINE,
                "OnlyPlayerBeforeDeadline",
                "early_settle_negctrl",
            )?;
            sim.scenario.early_settle_rejected = true;
        }
        5 => {
            // Negative control #2: stranger forfeit BEFORE forfeit_start must reject with ForfeitNotOpen (6058).
            let s = &sim.scenario;
            let ix = forfeit(s.program_id)
                .args(ForfeitInstructionData {
                    expected_loan_number: 1,
                })
                .accounts(ForfeitInstructionAccounts {
                    caller: meta(s.stranger, true, true),
                    config: meta(s.config, false, true),
                    loan: meta(s.loan, false, true),
                    player: meta(s.player, false, true),
                    custody: meta(s.custody, false, false),
                    card: meta(s.card, false, true),
                    collection: meta(s.collection, false, true),
                    treasury: meta(s.treasury, false, false),
                    claim_token: meta(s.claim_token, false, true),
                    custody_token: meta(s.custody_token, false, true),
                    usdc_mint: meta(pk(USDC_MINT), false, false),
                    core_program: meta(pk(CORE_PROGRAM), false, false),
                    token_program: meta(token_program_id(), false, false),
                    system_program: meta(pk(SYSTEM_PROGRAM), false, false),
                })
                .instruction();
            let stranger = s.stranger;
            let out = sim
                .world
                .transaction()
                .label("early_forfeit_negctrl")
                .instruction(ix)
                .signer(stranger)
                .expect_error()
                .send()?;
            assert_anchor_error(
                &out,
                ERR_FORFEIT_NOT_OPEN,
                "ForfeitNotOpen",
                "early_forfeit_negctrl",
            )?;
            sim.scenario.early_forfeit_rejected = true;
        }
        6 => {
            // Warp to `deadline` (before `recovery_at`):
            // Negative control #3 (every run): stranger settle strictly below floor must
            // reject with PriceBelowFloor (6041). For zero-drop runs, probe `floor - 1` so the
            // floor guard is genuinely exercised in every run, then settle at the $38 floor.
            let deadline = sim.scenario.deadline;
            sim.scenario.now = deadline;
            sim.world.warp_to_timestamp(deadline);
            let drop_bps = sim.scenario.buyback_price_drop_bps;
            let probe_price = if drop_bps == 0 {
                OPENING_QUOTE_PRICE - 1
            } else {
                sim.scenario.settled_price
            };
            let neg_out = send_settle(sim, probe_price, "settle_below_floor_negctrl", true)?;
            assert_anchor_error(
                &neg_out,
                ERR_PRICE_BELOW_FLOOR,
                "PriceBelowFloor",
                "settle_below_floor_negctrl",
            )?;
            sim.scenario.floor_guard_held = true;

            if drop_bps == 0 {
                sim.world.expire_blockhash();
                let pos_out = send_settle(sim, sim.scenario.settled_price, "settle", false)?;
                sim.scenario.settled_via_buyback = pos_out.ok;
            }
        }
        7 => {
            // If still open after deadline, warp to `recovery_at` (last hour of window)
            // where permissionless settlement accepts any price >= debt and rejects below debt
            // with PriceBelowDebt (6040).
            if !sim.scenario.settled_via_buyback {
                let rec = sim.scenario.recovery_at;
                sim.scenario.now = rec;
                sim.world.warp_to_timestamp(rec);
                let price = sim.scenario.settled_price;
                if price >= EXPECTED_DEBT {
                    let out = send_settle(sim, price, "settle", false)?;
                    sim.scenario.settled_via_buyback = out.ok;
                } else {
                    let out = send_settle(sim, price, "settle", true)?;
                    assert_anchor_error(&out, ERR_PRICE_BELOW_DEBT, "PriceBelowDebt", "settle")?;
                    sim.scenario.below_debt_rejected = true;
                    sim.scenario.settled_via_buyback = false;
                }
            }
        }
        8 => {
            if sim.scenario.settled_via_buyback {
                // Player claims settlement surplus from Claim ATA.
                let s = &sim.scenario;
                let before = spl_balance(&sim.world, &s.player_token);
                let ix = claim(s.program_id)
                    .args(ClaimInstructionData {})
                    .accounts(ClaimInstructionAccounts {
                        player: meta(s.player, true, false),
                        config: meta(s.config, false, false),
                        claim_authority: meta(s.claim_authority, false, false),
                        claim_token: meta(s.claim_token, false, true),
                        destination: meta(s.player_token, false, true),
                        usdc_mint: meta(pk(USDC_MINT), false, false),
                        token_program: meta(token_program_id(), false, false),
                    })
                    .instruction();
                let player = s.player;
                let out = sim
                    .world
                    .transaction()
                    .label("claim")
                    .instruction(ix)
                    .signer(player)
                    .record_outcome()
                    .send()?;
                sim.scenario.claimed_surplus = out.ok;
                let after = spl_balance(&sim.world, &sim.scenario.player_token);
                sim.scenario.claim_payout = after.saturating_sub(before);
            } else {
                // Buyback price dropped below debt: warp to `forfeit_start` (10 days) and forfeit.
                let open = sim.scenario.forfeit_start;
                sim.scenario.now = open;
                sim.world.warp_to_timestamp(open);
                let s = &sim.scenario;
                let ix = forfeit(s.program_id)
                    .args(ForfeitInstructionData {
                        expected_loan_number: 1,
                    })
                    .accounts(ForfeitInstructionAccounts {
                        caller: meta(s.stranger, true, true),
                        config: meta(s.config, false, true),
                        loan: meta(s.loan, false, true),
                        player: meta(s.player, false, true),
                        custody: meta(s.custody, false, false),
                        card: meta(s.card, false, true),
                        collection: meta(s.collection, false, true),
                        treasury: meta(s.treasury, false, false),
                        claim_token: meta(s.claim_token, false, true),
                        custody_token: meta(s.custody_token, false, true),
                        usdc_mint: meta(pk(USDC_MINT), false, false),
                        core_program: meta(pk(CORE_PROGRAM), false, false),
                        token_program: meta(token_program_id(), false, false),
                        system_program: meta(pk(SYSTEM_PROGRAM), false, false),
                    })
                    .instruction();
                let stranger = s.stranger;
                let out = sim
                    .world
                    .transaction()
                    .label("forfeit")
                    .instruction(ix)
                    .signer(stranger)
                    .record_outcome()
                    .send()?;
                sim.scenario.forfeited = out.ok;
            }
        }
        _ => {}
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// On-chain state readers used by invariants.rs.
// ---------------------------------------------------------------------------

pub fn spl_balance(world: &World, key: &Pubkey) -> u64 {
    match world.get_account(key) {
        Some(acc) if acc.data.len() >= SPL_AMOUNT_OFFSET + 8 => u64::from_le_bytes(
            acc.data[SPL_AMOUNT_OFFSET..SPL_AMOUNT_OFFSET + 8]
                .try_into()
                .unwrap(),
        ),
        _ => 0,
    }
}

/// Reads `(outstanding_principal, funded, next_loan_number, forfeited_unpaid)` from Config.
/// Config layout (after 8-byte discriminator):
///   version(1) + bump(1) + pool_bump(1) + paused(1) + 5*Pubkey(160) = 164
///   Limits (with longest_loan_secs = None -> 1 byte): 2+2+8+8+8+8+8+8+1 = 53
///   => total offset to `outstanding_principal` = 8 + 164 + 53 = 225.
pub fn read_config_totals(world: &World, config: &Pubkey) -> Option<(u64, u64, u64, u64)> {
    let acc = world.get_account(config)?;
    let d = &acc.data;
    // Check Option<i64> tag at offset 8 + 164 + 52 = 224.
    let opt_tag = *d.get(224)?;
    let base = if opt_tag == 0 { 225 } else { 233 };
    if d.len() < base + 64 {
        return None;
    }
    let u64_at = |off: usize| u64::from_le_bytes(d[off..off + 8].try_into().unwrap());
    let outstanding = u64_at(base);
    let funded = u64_at(base + 8);
    let next_loan_number = u64_at(base + 16);
    // treasury Pubkey at base + 24..base + 56
    let forfeited_unpaid = u64_at(base + 56);
    Some((outstanding, funded, next_loan_number, forfeited_unpaid))
}

pub fn card_owner(world: &World, card: &Pubkey) -> Option<Pubkey> {
    let acc = world.get_account(card)?;
    if acc.data.len() < 33 {
        return None;
    }
    let bytes: [u8; 32] = acc.data[1..33].try_into().ok()?;
    Some(Pubkey::new_from_array(bytes))
}

pub fn destination_owner_pk() -> Pubkey {
    pk(DESTINATION_OWNER)
}
