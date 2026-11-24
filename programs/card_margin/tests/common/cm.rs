use super::*;
use anchor_lang::{AccountDeserialize, InstructionData, ToAccountMetas};
use anchor_spl::associated_token::get_associated_token_address;
use card_margin::{accounts, instruction, state::Config, state::Limits};
use solana_sdk::{
    instruction::Instruction,
    pubkey::Pubkey,
    signature::{Keypair, Signer},
    system_program,
};

pub const USDC: u64 = 1_000_000;

pub fn refused(result: Result<(), String>, reason: &str, what: &str) {
    let error = result.expect_err(what);
    assert!(
        error.contains(reason),
        "{what}: expected {reason}, got\n{error}"
    );
}

pub fn config_address() -> Pubkey {
    Pubkey::find_program_address(&[b"config"], &card_margin::ID).0
}

pub fn pool_authority() -> Pubkey {
    Pubkey::find_program_address(&[b"pool"], &card_margin::ID).0
}

pub fn pool_token() -> Pubkey {
    get_associated_token_address(&pool_authority(), &pk(USDC_MINT))
}

pub fn default_limits() -> Limits {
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

pub fn initialize_ix(admin: &Pubkey, attestor: Pubkey, limits: Limits) -> Instruction {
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

pub fn update_config_ix(admin: &Pubkey, attestor: Pubkey, limits: Limits) -> Instruction {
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

pub fn set_paused_ix(admin: &Pubkey, paused: bool) -> Instruction {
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

pub fn set_treasury_ix(admin: &Pubkey, treasury: &Pubkey) -> Instruction {
    Instruction {
        program_id: card_margin::ID,
        accounts: accounts::SetTreasury {
            admin: *admin,
            treasury: *treasury,
            config: config_address(),
        }
        .to_account_metas(None),
        data: instruction::SetTreasury {}.data(),
    }
}

pub fn migrate_config_ix(admin: &Pubkey) -> Instruction {
    Instruction {
        program_id: card_margin::ID,
        accounts: accounts::MigrateConfig {
            admin: *admin,
            config: config_address(),
            system_program: system_program::id(),
        }
        .to_account_metas(None),
        data: instruction::MigrateConfig {}.data(),
    }
}

pub fn repay_forfeited_ix(
    admin: &Pubkey,
    admin_token: &Pubkey,
    amount: u64,
    expected_unpaid: u64,
) -> Instruction {
    Instruction {
        program_id: card_margin::ID,
        accounts: accounts::RepayForfeited {
            admin: *admin,
            config: config_address(),
            admin_token: *admin_token,
            pool_token: pool_token(),
            usdc_mint: pk(USDC_MINT),
            token_program: anchor_spl::token::ID,
        }
        .to_account_metas(None),
        data: instruction::RepayForfeited {
            amount,
            expected_unpaid,
        }
        .data(),
    }
}

/// A repayment that expects exactly the forfeited total the Config holds now.
pub fn repay_forfeited_now_ix(w: &World, amount: u64) -> Instruction {
    repay_forfeited_ix(
        &w.admin.pubkey(),
        &w.admin_token,
        amount,
        config(w).forfeited_unpaid,
    )
}

pub fn fund_pool_ix(admin: &Pubkey, admin_token: &Pubkey, amount: u64) -> Instruction {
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

pub fn withdraw_pool_ix(admin: &Pubkey, admin_token: &Pubkey, amount: u64) -> Instruction {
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

pub struct World {
    pub h: Harness,
    pub admin: Keypair,
    pub treasury: Keypair,
    pub attestor: Pubkey,
    pub attestor_key: Keypair,
    pub admin_token: Pubkey,
}

pub fn world() -> World {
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
    let attestor_key = Keypair::new();
    let treasury = Keypair::new();
    h.fund(&treasury.pubkey(), 2_000_000_000);
    World {
        h,
        admin,
        treasury,
        attestor: attestor_key.pubkey(),
        attestor_key,
        admin_token,
    }
}

/// The Config exists and the Treasury is still unset.
pub fn initialized() -> World {
    let mut w = world();
    let ix = initialize_ix(&w.admin.pubkey(), w.attestor, default_limits());
    w.h.send(&w.admin, &[], &[ix]).unwrap();
    w
}

/// The Config exists and the Treasury is set, as a Draw requires.
pub fn initialized_with_treasury() -> World {
    let mut w = initialized();
    let ix = set_treasury_ix(&w.admin.pubkey(), &w.treasury.pubkey());
    w.h.send(&w.admin, &[&w.treasury], &[ix]).unwrap();
    w
}

pub fn stranger(w: &mut World, usdc: u64) -> (Keypair, Pubkey) {
    let who = Keypair::new();
    w.h.fund(&who.pubkey(), 1_000_000_000);
    let token = get_associated_token_address(&who.pubkey(), &pk(USDC_MINT));
    set_token_account(&mut w.h.svm, &token, &pk(USDC_MINT), &who.pubkey(), usdc);
    (who, token)
}

pub fn config(w: &World) -> Config {
    let data = w.h.svm.get_account(&config_address()).unwrap().data;
    Config::try_deserialize(&mut data.as_slice()).unwrap()
}

pub fn config_bytes(w: &World) -> Vec<u8> {
    w.h.svm.get_account(&config_address()).unwrap().data
}

pub fn claim_authority_address(player: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[b"claim", player.as_ref()], &card_margin::ID).0
}

pub fn claim_token_address(player: &Pubkey) -> Pubkey {
    get_associated_token_address(&claim_authority_address(player), &pk(USDC_MINT))
}

pub fn loan_address(card: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[b"loan", card.as_ref()], &card_margin::ID).0
}

pub fn custody_address(card: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[b"custody", card.as_ref()], &card_margin::ID).0
}

pub fn deposit_card_ix(player: &Pubkey, card: &Pubkey, collection: &Pubkey) -> Instruction {
    Instruction {
        program_id: card_margin::ID,
        accounts: accounts::DepositCard {
            player: *player,
            config: config_address(),
            loan: loan_address(card),
            card: *card,
            collection: *collection,
            custody: custody_address(card),
            core_program: pk(CORE_PROGRAM),
            system_program: system_program::id(),
        }
        .to_account_metas(None),
        data: instruction::DepositCard {}.data(),
    }
}

pub fn reclaim_ix(
    player: &Pubkey,
    card: &Pubkey,
    collection: &Pubkey,
    loan_number: u64,
) -> Instruction {
    reclaim_with(player, card, collection, loan_number, None)
}

/// A Reclaim that carries the accounts needed to pay a debt: the Player's USDC account.
pub fn reclaim_paid_ix(
    player: &Pubkey,
    card: &Pubkey,
    collection: &Pubkey,
    loan_number: u64,
    player_token: &Pubkey,
) -> Instruction {
    reclaim_with(player, card, collection, loan_number, Some(player_token))
}

fn reclaim_with(
    player: &Pubkey,
    card: &Pubkey,
    collection: &Pubkey,
    loan_number: u64,
    player_token: Option<&Pubkey>,
) -> Instruction {
    let some = |key: Pubkey| player_token.map(|_| key);
    Instruction {
        program_id: card_margin::ID,
        accounts: accounts::Reclaim {
            player: *player,
            loan: loan_address(card),
            card: *card,
            collection: *collection,
            custody: custody_address(card),
            core_program: pk(CORE_PROGRAM),
            system_program: system_program::id(),
            config: some(config_address()),
            pool_token: some(pool_token()),
            player_token: player_token.copied(),
            usdc_mint: some(pk(USDC_MINT)),
            token_program: some(anchor_spl::token::ID),
        }
        .to_account_metas(None),
        data: instruction::Reclaim {
            expected_loan_number: loan_number,
        }
        .data(),
    }
}

pub fn loan(w: &World, card: &Pubkey) -> Option<card_margin::state::Loan> {
    let account = w.h.svm.get_account(&loan_address(card))?;
    if account.data.is_empty() {
        return None;
    }
    Some(card_margin::state::Loan::try_deserialize(&mut account.data.as_slice()).unwrap())
}

pub fn set_config(w: &mut World, change: impl FnOnce(&mut Config)) {
    let mut c = config(w);
    change(&mut c);
    let mut data = Vec::new();
    anchor_lang::AccountSerialize::try_serialize(&c, &mut data).unwrap();
    w.h.patch(&config_address(), |bytes| *bytes = data);
}

pub fn draw_ix(
    player: &Pubkey,
    attestor: &Pubkey,
    card: &Pubkey,
    collection: &Pubkey,
    player_token: &Pubkey,
    args: card_margin::instruction::Draw,
) -> Instruction {
    Instruction {
        program_id: card_margin::ID,
        accounts: accounts::Draw {
            player: *player,
            attestor: *attestor,
            config: config_address(),
            pool_authority: pool_authority(),
            pool_token: pool_token(),
            loan: loan_address(card),
            custody: custody_address(card),
            card: *card,
            collection: *collection,
            cc_policy: pk(POLICY),
            usdc_mint: pk(USDC_MINT),
            player_token: *player_token,
            claim_authority: claim_authority_address(player),
            claim_token: claim_token_address(player),
            instructions: anchor_lang::solana_program::sysvar::instructions::ID,
            token_program: anchor_spl::token::ID,
            associated_token_program: anchor_spl::associated_token::ID,
            system_program: system_program::id(),
        }
        .to_account_metas(None),
        data: args.data(),
    }
}

#[derive(Clone)]
pub struct Ed25519Spec {
    pub num_signatures: u8,
    pub offsets: [u16; 7],
    pub public_key: Pubkey,
    pub signature: [u8; 64],
    pub message: Vec<u8>,
}

impl Ed25519Spec {
    pub fn standard(public_key: Pubkey, signature: [u8; 64], message: Vec<u8>) -> Self {
        let size = message.len() as u16;
        Self {
            num_signatures: 1,
            offsets: [48, u16::MAX, 16, u16::MAX, 112, size, u16::MAX],
            public_key,
            signature,
            message,
        }
    }

    pub fn instruction(&self) -> Instruction {
        let mut data = vec![self.num_signatures, 0];
        for field in self.offsets {
            data.extend_from_slice(&field.to_le_bytes());
        }
        data.extend_from_slice(&self.public_key.to_bytes());
        data.extend_from_slice(&self.signature);
        data.extend_from_slice(&self.message);
        Instruction {
            program_id: pk(ED25519_PROGRAM),
            accounts: vec![],
            data,
        }
    }
}

impl Ed25519Spec {
    /// Two signatures over the same message, each with its own offsets: the precompile accepts it.
    pub fn two_signatures(
        public_key: Pubkey,
        signature: [u8; 64],
        message: Vec<u8>,
    ) -> Instruction {
        let size = message.len() as u16;
        let body = 2 + 28;
        let (pk, sig, msg) = (body as u16, (body + 32) as u16, (body + 96) as u16);
        let mut data = vec![2u8, 0];
        for _ in 0..2 {
            for field in [sig, u16::MAX, pk, u16::MAX, msg, size, u16::MAX] {
                data.extend_from_slice(&field.to_le_bytes());
            }
        }
        data.extend_from_slice(&public_key.to_bytes());
        data.extend_from_slice(&signature);
        data.extend_from_slice(&message);
        Instruction {
            program_id: pk_ed25519(),
            accounts: vec![],
            data,
        }
    }
}

fn pk_ed25519() -> Pubkey {
    pk(ED25519_PROGRAM)
}

pub fn compute_budget_ix(units: u32) -> Instruction {
    let mut data = vec![2u8];
    data.extend_from_slice(&units.to_le_bytes());
    Instruction {
        program_id: pk("ComputeBudget111111111111111111111111111111"),
        accounts: vec![],
        data,
    }
}

/// Everything `settle` needs about a Loan and a Quote. `player_destination` is only read when the Player settles.
pub struct SettleAccounts {
    pub caller: Pubkey,
    pub player: Pubkey,
    pub card: Pubkey,
    pub collection: Pubkey,
    pub destination: Pubkey,
    pub quote_marker: Pubkey,
    pub player_destination: Option<Pubkey>,
}

pub fn custody_token_address(card: &Pubkey) -> Pubkey {
    get_associated_token_address(&custody_address(card), &pk(USDC_MINT))
}

pub fn settle_ix(
    a: &SettleAccounts,
    loan_number: u64,
    quote: card_margin::quote::QuoteArgs,
) -> Instruction {
    Instruction {
        program_id: card_margin::ID,
        accounts: accounts::Settle {
            caller: a.caller,
            config: config_address(),
            loan: loan_address(&a.card),
            player: a.player,
            custody: custody_address(&a.card),
            card: a.card,
            collection: a.collection,
            custody_token: custody_token_address(&a.card),
            pool_token: pool_token(),
            player_destination: a.player_destination,
            claim_token: claim_token_address(&a.player),
            usdc_mint: pk(USDC_MINT),
            cc_policy: pk(POLICY),
            destination_owner: a.destination,
            treasury_token: pk(LANE_TREASURY),
            quote_marker: a.quote_marker,
            rent_vault: pk(RENT_VAULT),
            instructions: anchor_lang::solana_program::sysvar::instructions::ID,
            memo_program: pk(MEMO_PROGRAM),
            cc_program: pk(CC_PROGRAM),
            core_program: pk(CORE_PROGRAM),
            token_program: anchor_spl::token::ID,
            associated_token_program: anchor_spl::associated_token::ID,
            system_program: system_program::id(),
        }
        .to_account_metas(None),
        data: instruction::Settle {
            expected_loan_number: loan_number,
            quote,
        }
        .data(),
    }
}

pub fn claim_ix(player: &Pubkey, destination: &Pubkey) -> Instruction {
    Instruction {
        program_id: card_margin::ID,
        accounts: accounts::Claim {
            player: *player,
            config: config_address(),
            claim_authority: claim_authority_address(player),
            claim_token: claim_token_address(player),
            destination: *destination,
            usdc_mint: pk(USDC_MINT),
            token_program: anchor_spl::token::ID,
        }
        .to_account_metas(None),
        data: instruction::Claim {}.data(),
    }
}

pub fn forfeit_ix(
    caller: &Pubkey,
    player: &Pubkey,
    card: &Pubkey,
    collection: &Pubkey,
    treasury: &Pubkey,
    loan_number: u64,
) -> Instruction {
    Instruction {
        program_id: card_margin::ID,
        accounts: accounts::Forfeit {
            caller: *caller,
            config: config_address(),
            loan: loan_address(card),
            player: *player,
            custody: custody_address(card),
            card: *card,
            collection: *collection,
            treasury: *treasury,
            claim_token: claim_token_address(player),
            custody_token: custody_token_address(card),
            usdc_mint: pk(USDC_MINT),
            core_program: pk(CORE_PROGRAM),
            token_program: anchor_spl::token::ID,
            system_program: system_program::id(),
        }
        .to_account_metas(None),
        data: instruction::Forfeit {
            expected_loan_number: loan_number,
        }
        .data(),
    }
}
