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

/// A defaulted Card was bought. `to_player` is everything credited to the Player's Claim account, so
/// `to_pool + to_player == price + prior_balance`.
#[event]
pub struct DefaultSold {
    pub loan_number: u64,
    pub card: Pubkey,
    pub player: Pubkey,
    pub buyer: Pubkey,
    pub price: u64,
    pub to_pool: u64,
    pub to_player: u64,
    pub prior_balance: u64,
}
