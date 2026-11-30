use crate::errors::CardMarginError;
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
    require!(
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
        require!(ok, CardMarginError::SettingOutOfBounds);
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
