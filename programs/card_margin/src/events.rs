use anchor_lang::prelude::*;

/// A Loan was closed by its Player, who took the Card back. `paid` is 0 for a Loan that was never drawn.
#[event]
pub struct Reclaimed {
    pub loan_number: u64,
    pub card: Pubkey,
    pub player: Pubkey,
    pub paid: u64,
}

/// A Loan was closed by a sale of its Card to Collector Crypt.
#[event]
pub struct Settled {
    pub loan_number: u64,
    pub card: Pubkey,
    pub player: Pubkey,
    pub caller: Pubkey,
    pub price: u64,
    pub to_pool: u64,
    pub to_player: u64,
}
