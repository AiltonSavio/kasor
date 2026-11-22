use anchor_lang::prelude::*;

#[error_code]
pub enum CardMarginError {
    #[msg("A setting is outside its hard bounds")]
    SettingOutOfBounds,
    #[msg("The amount must be above zero")]
    ZeroAmount,
    #[msg("The policy account is not owned by the cc_buyback program")]
    PolicyNotOwnedByCcBuyback,
    #[msg("Only the program's upgrade authority may initialize it")]
    NotUpgradeAuthority,
}
