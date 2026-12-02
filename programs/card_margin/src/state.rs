use crate::errors::{check, fail, CardMarginError};
use anchor_lang::prelude::*;

pub const CONFIG_SEED: &[u8] = b"config";
pub const POOL_SEED: &[u8] = b"pool";
pub const LOAN_SEED: &[u8] = b"loan";
pub const CUSTODY_SEED: &[u8] = b"custody";
pub const CLAIM_SEED: &[u8] = b"claim";

pub const USDC: u64 = 1_000_000;
pub const HARD_MAX_DRAW_BPS: u16 = 9_500;
pub const HARD_MAX_FEE_BPS: u16 = 500;
/// The most a full Loan may owe (the share with its fee on top) as a share of the Buyback Price it was drawn against,
/// before rounding: `max_draw_bps * (10_000 + fee_bps) <= HARD_MAX_DEBT_BPS * 10_000`. Settle refuses a price below
/// the debt, so the rest, about 4%, is how far a later price may fall before the Card can no longer be sold. The fee
/// rounds up to a base unit, so the debt is at most `ceil(0.96 * price)`, which never passes the price.
pub const HARD_MAX_DEBT_BPS: u16 = 9_600;
pub const HARD_MAX_LOAN: u64 = 500 * USDC;
pub const HARD_MAX_OUTSTANDING: u64 = 5_000 * USDC;
pub const HARD_MAX_WINDOW_SECS: i64 = 31 * 86_400;
pub const SHORTEST_LONGEST_LOAN_SECS: i64 = 60;

/// The last stretch of a Buyback Window, in which anyone may settle at any price that covers the debt.
pub const RECOVERY_SECS: i64 = 3_600;

/// Version 2 adds the Treasury and the forfeited total. Version 1 is the layout devnet's Config account still has.
pub const CONFIG_VERSION: u8 = 2;
/// The size of a version 1 Config account, discriminator included: the only old size `migrate_config` accepts.
pub const CONFIG_V1_LEN: usize = 257;
/// Version 3 can be forfeited. The constants below belong to it; changing one means version 4. Version 2 was the
/// Default Sale's terms (the Player keeps the surplus); it was never deployed and is refused everywhere as unknown, so
/// no number ever means two sets of terms a Player can sign.
pub const LOAN_VERSION: u8 = 3;
/// The Buyback Window Collector Crypt gives a Card on mainnet, in seconds.
pub const STANDARD_WINDOW_SECS: i64 = 259_200;
/// Time after the Buyback Window in which only the Player can take the Card back.
pub const GRACE_SECS: i64 = 604_800;
pub const STANDARD_CORE: u8 = 0;
/// A programmable NFT: a Token Metadata mint held in a token account, not a Core asset.
pub const STANDARD_PNFT: u8 = 1;
/// A legacy Token Metadata NFT (token standard 0): an SPL Token mint, no TokenRecord, no rule set.
pub const STANDARD_LEGACY: u8 = 2;

/// Loans of version 1 predate forfeiture; they keep the exits they were drawn with and can never be forfeited.
pub const VERSION_WITHOUT_FORFEIT: u8 = 1;
/// Loans of version 3 can be forfeited once the Grace Period has passed. The forfeiture constants belong to this version alone.
pub const VERSION_WITH_FORFEIT: u8 = 3;

/// Every Loan version whose open Loans keep Reclaim and Settle. A version is taken off this list never: an open Loan
/// would lose its exits. Raising `LOAN_VERSION` means adding the new number here, with its exit rules, in the same change.
pub const SUPPORTED_VERSIONS: [u8; 2] = [VERSION_WITHOUT_FORFEIT, VERSION_WITH_FORFEIT];

pub const fn is_supported_version(version: u8) -> bool {
    let mut remaining: &[u8] = &SUPPORTED_VERSIONS;
    while let Some((&supported, rest)) = remaining.split_first() {
        if supported == version {
            return true;
        }
        remaining = rest;
    }
    false
}

const _: () = assert!(
    is_supported_version(LOAN_VERSION),
    "LOAN_VERSION is not in SUPPORTED_VERSIONS: add the new version and its exit rules to SUPPORTED_VERSIONS (state.rs), Reclaim, Settle and Forfeit"
);

/// Draw, Reclaim and Settle accept the versions in `SUPPORTED_VERSIONS` and refuse any other number.
pub fn require_known_version(version: u8) -> Result<()> {
    check!(
        is_supported_version(version),
        CardMarginError::UnknownLoanVersion
    );
    Ok(())
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub struct Limits {
    /// Largest Draw as a share of the Buyback Price, in basis points.
    pub max_draw_bps: u16,
    /// Fee as a share of principal, in basis points.
    pub fee_bps: u16,
    /// Smallest Draw, in USDC base units.
    pub min_draw: u64,
    /// Largest single Loan, in USDC base units.
    pub max_loan: u64,
    /// Largest total principal outstanding, in USDC base units.
    pub max_outstanding: u64,
    /// Seconds kept free before the end of the Buyback Window; at least twice `RECOVERY_SECS`, so the
    /// Deadline always comes an hour before the recovery interval.
    pub window_buffer_secs: i64,
    /// Least time between a Draw and the end of the buffered Buyback Window (the window end minus
    /// `window_buffer_secs`), in seconds. It is not a promise about the Longest Loan, which can end the Loan sooner.
    pub min_time_left_secs: i64,
    /// Latest acceptable end of the Buyback Window, in seconds after the Draw.
    pub max_window_secs: i64,
    /// Longest Loan in seconds; `None` means the Deadline follows the Buyback Window only.
    pub longest_loan_secs: Option<i64>,
}

impl Limits {
    pub fn validate(&self) -> Result<()> {
        let ok = (1..=HARD_MAX_DRAW_BPS).contains(&self.max_draw_bps)
            && self.fee_bps <= HARD_MAX_FEE_BPS
            && u64::from(self.max_draw_bps)
                .saturating_mul(u64::from(self.fee_bps).saturating_add(10_000))
                <= u64::from(HARD_MAX_DEBT_BPS).saturating_mul(10_000)
            && self.min_draw > 0
            && self.min_draw <= self.max_loan
            && self.max_loan <= HARD_MAX_LOAN
            && self.max_loan <= self.max_outstanding
            && self.max_outstanding <= HARD_MAX_OUTSTANDING
            && self.window_buffer_secs >= 2 * RECOVERY_SECS
            && self.min_time_left_secs >= 0
            && self.max_window_secs <= HARD_MAX_WINDOW_SECS
            && self
                .window_buffer_secs
                .saturating_add(self.min_time_left_secs)
                < self.max_window_secs
            && self.longest_loan_secs.is_none_or(|secs| {
                (SHORTEST_LONGEST_LOAN_SECS..=self.max_window_secs).contains(&secs)
            });
        check!(ok, CardMarginError::SettingOutOfBounds);
        Ok(())
    }
}

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub version: u8,
    pub bump: u8,
    pub pool_bump: u8,
    pub paused: bool,
    pub admin: Pubkey,
    pub attestor: Pubkey,
    pub usdc_mint: Pubkey,
    pub cc_program: Pubkey,
    pub cc_policy: Pubkey,
    pub limits: Limits,
    /// Principal of every Loan that has not been repaid, including a Loan Collector Crypt failed to buy back.
    pub outstanding_principal: u64,
    /// USDC the admin has put in, net of what the admin has taken out. USDC sent by anyone else is not counted.
    pub funded: u64,
    pub next_loan_number: u64,
    /// The wallet every forfeited Card goes to. The default (all zero) key means it is not set yet.
    pub treasury: Pubkey,
    /// Principal of forfeited Loans the admin has not yet paid back into the Pool. It counts against the cap.
    pub forfeited_unpaid: u64,
}

/// The version 1 Config layout, kept only so `migrate_config` can read an account written before the Treasury existed.
/// `Limits::longest_loan_secs` is an `Option`, so a version 1 account's fields can end up to eight bytes before the end
/// of its allocation: the new fields cannot simply be appended at a fixed offset.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug)]
pub struct ConfigV1 {
    pub version: u8,
    pub bump: u8,
    pub pool_bump: u8,
    pub paused: bool,
    pub admin: Pubkey,
    pub attestor: Pubkey,
    pub usdc_mint: Pubkey,
    pub cc_program: Pubkey,
    pub cc_policy: Pubkey,
    pub limits: Limits,
    pub outstanding_principal: u64,
    pub funded: u64,
    pub next_loan_number: u64,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum LoanState {
    Deposited,
    Drawn,
}

#[account]
#[derive(InitSpace)]
pub struct Loan {
    pub version: u8,
    pub bump: u8,
    pub custody_bump: u8,
    pub state: LoanState,
    /// 0 is a Metaplex Core asset.
    pub standard: u8,
    pub loan_number: u64,
    /// The Config address of the Pool this Loan draws from.
    pub pool: Pubkey,
    pub player: Pubkey,
    pub card: Pubkey,
    pub principal: u64,
    pub fee: u64,
    pub floor: u64,
    pub window_end: i64,
    pub deadline: i64,
    pub deposited_at: i64,
    pub drawn_at: i64,
    /// From here on anyone may settle at any price that covers principal plus fee: `window_end - RECOVERY_SECS`.
    pub recovery_at: i64,
}

#[cfg(test)]
mod version_tests {
    use super::*;

    #[test]
    fn exactly_versions_1_and_3_are_supported() {
        for version in 0..=u8::MAX {
            assert_eq!(
                is_supported_version(version),
                version == 1 || version == 3,
                "version {version}"
            );
        }
    }
}

// ---------------------------------------------------------------- Pack Split (ticket 77, ADRs 0006 and 0007)

pub const SPLIT_CONFIG_SEED: &[u8] = b"split_config";
pub const PACK_SPLIT_SEED: &[u8] = b"pack_split";
/// Each split's reserve: the USDC set aside from Kasor's pool when its pack is paid for, so a reimbursement is always backed.
pub const SPLIT_RESERVE_SEED: &[u8] = b"split_reserve";
/// The authority of Kasor's reimbursement pool, the USDC the admin keeps to back paid packs.
pub const REIMBURSE_SEED: &[u8] = b"reimburse_pool";
pub const SPLIT_VERSION: u8 = 1;
pub const MAX_SPLIT_ANSWERS: usize = 6;
pub const HARD_MAX_SPLIT_POT: u64 = 5_000 * USDC;
pub const HARD_MAX_IN_FLIGHT: u64 = 10_000 * USDC;
/// A question Kasor's server answers from the Card's metadata (Grade, Gen 1).
pub const QUESTION_ATTESTED: u8 = 0;
/// A question about the Card's value: each answer is a range of insured value, checked against Collector Crypt's Quote.
pub const QUESTION_VALUE: u8 = 1;

/// What the admin sets for every split opened afterwards; an open split keeps the copy it was opened with.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub struct SplitSettings {
    /// Kasor's server: it co-signs each split's prices and confirms its reservation, its Card and its answer.
    pub server: Pubkey,
    /// Collector Crypt's USDC account that receives pack payments.
    pub cc_treasury: Pubkey,
    /// The key that signs Collector Crypt's pack transactions.
    pub cc_fee_payer: Pubkey,
    /// The most USDC that may be paid for packs whose Card has not arrived yet.
    pub in_flight_cap: u64,
    pub max_pot: u64,
    pub join_secs: i64,
    pub buy_secs: i64,
    pub decide_secs: i64,
}

impl SplitSettings {
    pub fn in_bounds(&self) -> bool {
        self.server != Pubkey::default()
            && self.cc_treasury != Pubkey::default()
            && self.cc_fee_payer != Pubkey::default()
            && (1..=HARD_MAX_IN_FLIGHT).contains(&self.in_flight_cap)
            && (1..=HARD_MAX_SPLIT_POT).contains(&self.max_pot)
            && (60..=86_400).contains(&self.join_secs)
            && (60..=3_600).contains(&self.buy_secs)
            && (3_600..=STANDARD_WINDOW_SECS).contains(&self.decide_secs)
    }
}

#[account]
#[derive(InitSpace)]
pub struct SplitConfig {
    pub version: u8,
    pub bump: u8,
    pub paused: bool,
    /// The id the next split takes; never set by an admin.
    pub next_split_id: u64,
    /// Bumped by every change of the settings.
    pub revision: u64,
    /// USDC paid for packs whose Card has not been confirmed yet.
    pub in_flight: u64,
    pub server: Pubkey,
    pub cc_treasury: Pubkey,
    pub cc_fee_payer: Pubkey,
    pub in_flight_cap: u64,
    pub max_pot: u64,
    pub join_secs: i64,
    pub buy_secs: i64,
    pub decide_secs: i64,
}

impl SplitConfig {
    pub fn apply(&mut self, s: &SplitSettings) {
        self.server = s.server;
        self.cc_treasury = s.cc_treasury;
        self.cc_fee_payer = s.cc_fee_payer;
        self.in_flight_cap = s.in_flight_cap;
        self.max_pot = s.max_pot;
        self.join_secs = s.join_secs;
        self.buy_secs = s.buy_secs;
        self.decide_secs = s.decide_secs;
    }
}

/// What Kasor's server approves when a split opens: which machine, its buyback rate, and the question.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug)]
pub struct SplitTerms {
    pub machine: [u8; 32],
    pub buyback_bps: u16,
    pub question: [u8; 32],
    pub question_kind: u8,
    pub bounds: [u64; MAX_SPLIT_ANSWERS],
}

#[derive(
    AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, Default, InitSpace,
)]
pub struct SplitAnswer {
    pub price: u64,
    /// The default key while nobody holds the answer.
    pub holder: Pubkey,
    pub refunded: bool,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum SplitState {
    /// Taking Players.
    Open,
    /// Every answer is held; the pack can be bought.
    Full,
    /// The pack is paid for; its Card is awaited.
    Paid,
    /// The Card went to the holder of the true answer.
    Done,
    /// Stakes are going back to their holders.
    Refunding,
    /// The pack never arrived and every stake was paid back. The split stays as the receipt that lets a Card arriving
    /// later go to Kasor's Treasury.
    Reimbursed,
    /// The opener took their stake back while alone.
    Cancelled,
}

#[account]
#[derive(InitSpace)]
pub struct PackSplit {
    pub version: u8,
    pub bump: u8,
    pub split_id: u64,
    pub opener: Pubkey,
    /// The hash of the machine's code: the pack must come from it.
    pub machine: [u8; 32],
    /// The machine's buyback rate, which turns a Quote price back into the Card's insured value.
    pub buyback_bps: u16,
    /// The hash of the question, its classifier version and the pricing snapshot the server approved.
    pub question: [u8; 32],
    pub question_kind: u8,
    /// For a value question, the lowest insured value of each answer in micro-USD, from 0 and rising; an answer runs up to the
    /// next answer's bound, the last one has no top.
    pub bounds: [u64; MAX_SPLIT_ANSWERS],
    pub pot: u64,
    pub answer_count: u8,
    pub answers: [SplitAnswer; MAX_SPLIT_ANSWERS],
    /// The settings this split opened with.
    pub server: Pubkey,
    pub cc_treasury: Pubkey,
    pub cc_fee_payer: Pubkey,
    pub buy_secs: i64,
    pub decide_secs: i64,
    pub join_deadline: i64,
    pub buy_deadline: i64,
    pub decide_deadline: i64,
    pub state: SplitState,
    /// The pack's memo once it is paid for (`cc-<uuid>:open`).
    pub memo: [u8; 44],
    pub card: Pubkey,
    pub true_answer: u8,
}

impl PackSplit {
    pub fn held(&self) -> impl Iterator<Item = &SplitAnswer> {
        self.answers
            .iter()
            .take(self.answer_count as usize)
            .filter(|a| a.holder != Pubkey::default())
    }

    /// The answer at `index`, refused when the split has no such answer.
    pub fn answer_mut(&mut self, index: u8) -> Result<&mut SplitAnswer> {
        check!(
            index < self.answer_count,
            crate::errors::CardMarginError::NoSuchAnswer
        );
        self.answers
            .get_mut(index as usize)
            .ok_or_else(|| fail(crate::errors::CardMarginError::NoSuchAnswer))
    }
}
