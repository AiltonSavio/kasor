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
    #[msg("The account is not a Metaplex Core asset")]
    NotACoreAsset,
    #[msg("The Card's data is cut short or malformed")]
    MalformedCard,
    #[msg("The Player does not hold the Card")]
    CardNotHeldByPlayer,
    #[msg("The collection account is not the Card's collection")]
    CollectionMismatch,
    #[msg("The Card is frozen")]
    CardFrozen,
    #[msg("The Card carries a plugin that Collector Crypt's Cards do not")]
    CardHasForeignPlugin,
    #[msg("Only the Loan's Player may do this")]
    NotLoanPlayer,
    #[msg("The Loan has a debt; this path only returns a Card that was never drawn against")]
    LoanNotDeposited,
}
