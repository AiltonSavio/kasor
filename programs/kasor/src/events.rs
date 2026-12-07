use anchor_lang::prelude::*;

/// A Loan was closed by its Player, who took the Card back. `paid` is 0 for a Loan that was never drawn.
#[event]
pub struct Reclaimed {
    pub loan_number: u64,
    pub card: Pubkey,
    pub player: Pubkey,
    pub paid: u64,
}

/// A Loan was closed by a sale of its Card to Collector Crypt. `to_player` is everything the Custody's USDC account held
/// beyond the debt, so it can exceed `price - to_pool` by `prior_balance`; it went to the Claim account when
/// `to_claim` is true and to the Player's own account otherwise.
#[event]
pub struct Settled {
    pub loan_number: u64,
    pub card: Pubkey,
    pub player: Pubkey,
    pub caller: Pubkey,
    pub price: u64,
    pub to_pool: u64,
    pub to_player: u64,
    pub prior_balance: u64,
    pub to_claim: bool,
}

/// The Player moved the whole balance of their Claim account to an account of their own.
#[event]
pub struct Claimed {
    pub player: Pubkey,
    pub amount: u64,
}

/// A Loan was forfeited: its Card went to the Treasury and its debt was cleared. `receipt_balance` is what the Custody's
/// USDC account held, and `receipt_swept` is what moved to the Player's Claim account (0 when it was left or absent).
#[event]
pub struct Forfeited {
    pub loan_number: u64,
    pub card: Pubkey,
    pub player: Pubkey,
    pub caller: Pubkey,
    pub treasury: Pubkey,
    pub principal: u64,
    pub fee: u64,
    pub receipt_balance: u64,
    pub receipt_swept: u64,
}

/// A Loan whose compressed Card the Custody can never move again (Collector Crypt burned it, moved it away or made it
/// non-transferable) was closed as a Forfeit is, without the Card: the Treasury owes the Pool `principal`, 0 for a Loan
/// never drawn. `owner_now` is who the tree showed owning the Card, none when it was burned; it says nothing about who
/// moved it. `receipt_balance` and `receipt_swept` are as in `Forfeited`.
#[event]
pub struct LostCardForfeited {
    pub loan_number: u64,
    pub card: Pubkey,
    pub player: Pubkey,
    pub caller: Pubkey,
    pub owner_now: Option<Pubkey>,
    pub principal: u64,
    pub fee: u64,
    pub receipt_balance: u64,
    pub receipt_swept: u64,
}

/// The Treasury was named, once.
#[event]
pub struct TreasurySet {
    pub treasury: Pubkey,
}

/// The admin paid forfeited principal back into the Pool. `remaining` is the forfeited principal still unpaid.
#[event]
pub struct ForfeitedRepaid {
    pub amount: u64,
    pub remaining: u64,
}
