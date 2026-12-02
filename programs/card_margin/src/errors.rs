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
    #[msg("A drawn Loan needs the Config, the Pool's and the Player's USDC accounts, the mint and the token program")]
    RepaymentAccountsMissing,
    #[msg("The mint is not the Config's USDC mint")]
    WrongMint,
    #[msg("The account is not the Pool's USDC account")]
    WrongPoolToken,
    #[msg("The account is not a USDC account of the Loan's Player")]
    WrongPlayerToken,
    #[msg("New Draws are paused")]
    Paused,
    #[msg("The signer is not the Config's Attestor")]
    NotAttestor,
    #[msg("The Loan has already been drawn")]
    LoanAlreadyDrawn,
    #[msg("The Card is not held by its Custody")]
    CardNotInCustody,
    #[msg("The policy account is not the one in the Config")]
    PolicyAddressMismatch,
    #[msg("The policy account is not the length of a cc_buyback policy")]
    PolicyWrongLength,
    #[msg("The policy account does not carry the cc_buyback policy discriminator")]
    PolicyWrongDiscriminator,
    #[msg("The instructions account is not the instructions sysvar")]
    NotInstructionsSysvar,
    #[msg("The instruction at the given index is not an Ed25519 verification")]
    NotAnEd25519Instruction,
    #[msg("The Ed25519 instruction must verify exactly one signature")]
    Ed25519WrongSignatureCount,
    #[msg("The Ed25519 instruction reads its signature, key or message from another instruction")]
    Ed25519ReferencesAnotherInstruction,
    #[msg("The Ed25519 message is not 32 bytes")]
    Ed25519WrongMessageSize,
    #[msg("An Ed25519 offset points past the end of the instruction")]
    Ed25519OutOfBounds,
    #[msg("The Ed25519 signer is not the Quote signer in the cc_buyback policy")]
    QuoteSignerMismatch,
    #[msg("The signed message is not the Quote for this Custody and Card")]
    QuoteMessageMismatch,
    #[msg("The Quote has expired")]
    QuoteExpired,
    #[msg("The Quote's memo is over the limit for this instruction")]
    MemoTooLong,
    #[msg("The end of the Buyback Window is not in the future or is beyond the configured limit")]
    WindowEndOutOfBounds,
    #[msg("Too little time is left before the Deadline")]
    TooLittleTimeLeft,
    #[msg("The principal is below the smallest Draw")]
    BelowSmallestDraw,
    #[msg("The principal is above the share of the Buyback Price a Draw may take")]
    AboveShareLimit,
    #[msg("The principal is above the largest single Loan")]
    AboveLoanCap,
    #[msg("The principal would push the total outstanding above its cap")]
    AboveTotalCap,
    #[msg("The Loan has not been drawn")]
    LoanNotDrawn,
    #[msg("Before the Deadline only the Loan's Player may settle")]
    OnlyPlayerBeforeDeadline,
    #[msg("The price does not cover the debt")]
    PriceBelowDebt,
    #[msg("The price is below the Floor")]
    PriceBelowFloor,
    #[msg("The price does not cover principal plus fee")]
    PriceDoesNotCoverDebt,
    #[msg("The payout is not exactly the Quote's price")]
    PayoutMismatch,
    #[msg("The destination is not the one the Quote names")]
    WrongDestination,
    #[msg("The account is not the Custody's USDC account")]
    WrongCustodyToken,
    #[msg("The program is not the Config's cc_buyback")]
    WrongCcProgram,
    #[msg("The program is not Metaplex Core")]
    WrongCoreProgram,
    #[msg("The program is not the memo program")]
    WrongMemoProgram,
    #[msg("The Loan number is not the one the instruction was signed for")]
    LoanNumberMismatch,
    #[msg("The account is not the Player's Claim account")]
    WrongClaimToken,
    #[msg("The destination is not a USDC account of the Loan's Player")]
    WrongPlayerDestination,
    #[msg("The Player settles into a USDC account they pass; none was given")]
    PlayerDestinationMissing,
    #[msg("The Claim account holds nothing")]
    NothingToClaim,
    #[msg("The terms version is not the one this program offers")]
    WrongTermsVersion,
    #[msg("The fee is above the largest fee the Player accepted")]
    FeeAboveMax,
    #[msg("The Loan's version is not one this program knows")]
    UnknownLoanVersion,
    #[msg("A version 1 Loan cannot be forfeited")]
    ForfeitNeedsVersion3,
    #[msg("The Loan cannot be forfeited yet")]
    ForfeitNotOpen,
    #[msg("The account is not the Treasury named in the Config")]
    WrongTreasury,
    #[msg("The Deadline is earlier than the earliest the Player accepted")]
    DeadlineBelowMin,
    #[msg("The Treasury is not set yet")]
    TreasuryNotSet,
    #[msg("The Treasury is already set and cannot be changed")]
    TreasuryAlreadySet,
    #[msg("The Treasury must be a real address")]
    InvalidTreasury,
    #[msg("The Config account has a size or version this migration does not know")]
    UnknownConfigLayout,
    #[msg("Only the Config's admin may do this")]
    NotAdmin,
    #[msg("The amount is above the forfeited principal not yet paid back")]
    AboveForfeitedUnpaid,
    #[msg("The forfeited total is not the one the admin expected")]
    ForfeitedTotalChanged,
    #[msg("The Loan is for another standard of Card than this instruction handles")]
    WrongCardStandard,
    #[msg(
        "An account of the pNFT is not the canonical one or is not shaped as a pNFT's account is"
    )]
    WrongPnftAccount,
    #[msg("The token is not a programmable NFT")]
    NotAProgrammableNft,
    #[msg("The pNFT is not in Collector Crypt's verified collection")]
    PnftCollectionMismatch,
    #[msg("The pNFT's rule set is not the Foundation rule set")]
    RuleSetNotAllowed,
    #[msg("The rule set account is not the one the pNFT's Metadata names")]
    RuleSetMismatch,
    #[msg("The pNFT's token account or TokenRecord has a delegate, a close authority or a lock")]
    PnftEncumbered,
    #[msg("The Player does not hold the pNFT in the token account passed")]
    PnftNotHeldByPlayer,
    #[msg("The Custody does not hold the pNFT")]
    PnftNotInCustody,
    #[msg("The account is not the rent destination in the Collector Crypt policy")]
    WrongRentDestination,
    #[msg("The Treasury's token account cannot receive the Card")]
    WrongTreasuryToken,
    #[msg("The destination token account cannot receive the Card")]
    WrongDestinationToken,
    #[msg("The account is not the Token Metadata program")]
    WrongTokenMetadataProgram,
    #[msg("The account is not the Auth Rules program")]
    WrongAuthRulesProgram,
    #[msg("A wallet that pays must be a signer owned by the System program, not executable, with no data")]
    PayerNotPlainWallet,
    #[msg("A stranger's Settle must be paid by its caller")]
    PayerNotCaller,
    #[msg("The signer is not the split's Kasor server")]
    NotSplitServer,
    #[msg("A split has from 2 to 6 answers")]
    AnswerCountOutOfBounds,
    #[msg("The pot is above the largest a split may hold")]
    PotAboveMax,
    #[msg("The split has no such answer")]
    NoSuchAnswer,
    #[msg("The split id is not the next one")]
    WrongSplitId,
    #[msg("Another Player already holds that answer")]
    AnswerTaken,
    #[msg("The Player already holds an answer in this split")]
    AlreadyHoldsAnswer,
    #[msg("The price is not the one recorded for that answer")]
    PriceMismatch,
    #[msg("The split no longer takes Players")]
    JoinClosed,
    #[msg("Only an open split held by its opener alone can be cancelled")]
    SplitNotCancellable,
    #[msg("Stakes cannot be refunded now")]
    RefundNotOpen,
    #[msg("That stake has already been refunded")]
    AlreadyRefunded,
    #[msg("The account is not the holder of that answer")]
    NotTheHolder,
    #[msg("Nobody holds that answer")]
    AnswerNotHeld,
    #[msg("The pack message is not exactly a Collector Crypt pack payment")]
    PackMalformed,
    #[msg("Every answer must be held before the pack is bought")]
    SplitNotFull,
    #[msg("The time to buy this split's pack has passed")]
    BuyClosed,
    #[msg("The pack's reservation has expired")]
    ReservationExpired,
    #[msg("Paying for this pack would put more USDC in flight than the cap allows")]
    InFlightCapReached,
    #[msg("The pack message is not signed by Collector Crypt's pack signer")]
    NotCcSigned,
    #[msg("The pack was not asked for by this split, or is not paid from its escrow")]
    PackNotForSplit,
    #[msg("The pack is not paid to this split's Collector Crypt treasury")]
    PackWrongTreasury,
    #[msg("The pack's price is not the split's pot")]
    PackAmountMismatch,
    #[msg("The transaction's memo is not the pack's memo")]
    MemoMismatch,
    #[msg("The pack payment's transaction holds an instruction it may not")]
    UnexpectedInstruction,
    #[msg("This instruction must be called directly by the transaction")]
    NotTopLevel,
    #[msg("A value question's bounds must start at zero and rise")]
    BadBounds,
    #[msg("The split's pack has not been paid for")]
    SplitNotPaid,
    #[msg("The time to confirm this split's Card has passed")]
    DecideClosed,
    #[msg("The split does not hold that Card")]
    CardNotHeldBySplit,
    #[msg("A value question needs Collector Crypt's Quote for the Card")]
    QuoteRequired,
    #[msg("The Quote puts the Card in another answer")]
    AnswerOutOfRange,
    #[msg("The split cannot be reimbursed now")]
    ReimburseNotOpen,
    #[msg("Only a reimbursed split may release a Card that arrived late")]
    NoLateCard,
    #[msg("The split still owes a stake or holds a Card")]
    SplitNotClosable,
    #[msg("An account of the legacy NFT is not the canonical one or is not shaped as a legacy NFT's account is")]
    WrongLegacyAccount,
    #[msg("The token is not a legacy NFT (Token Metadata NonFungible with no programmable configuration)")]
    NotALegacyNft,
    #[msg("The legacy NFT is not in Collector Crypt's verified collection")]
    LegacyCollectionMismatch,
    #[msg("The Player does not hold the legacy NFT in the token account passed")]
    LegacyNotHeldByPlayer,
    #[msg("The Custody does not hold the legacy NFT")]
    LegacyNotInCustody,
    #[msg("The legacy NFT's token account is frozen")]
    LegacyCardFrozen,
    #[msg("The legacy NFT's token account has a delegate or a close authority")]
    LegacyEncumbered,
}

/// The error `anchor_lang::error!(code)` builds, made in one place. `error!` writes the name, the message, the origin
/// and the conversion out at every call, about 160 bytes of program each; this function is called instead. Through
/// `#[track_caller]` its origin is the caller's file and line, the same ones `error!` written there would log.
#[inline(never)]
#[track_caller]
pub(crate) fn fail(code: CardMarginError) -> Error {
    let at = core::panic::Location::caller();
    Error::from(AnchorError {
        error_name: code.name(),
        error_code_number: code.into(),
        error_msg: code.to_string(),
        error_origin: Some(ErrorOrigin::Source(Source {
            filename: at.file(),
            line: at.line(),
        })),
        compared_values: None,
    })
}

/// The error `require_keys_eq!(left, right, code)` returns: `fail(code)` with both keys.
#[inline(never)]
#[track_caller]
pub(crate) fn fail_keys(code: CardMarginError, left: Pubkey, right: Pubkey) -> Error {
    fail(code).with_pubkeys((left, right))
}

/// `require!(invariant, code)` through `fail`: the same error, code and logged origin.
macro_rules! check {
    ($invariant:expr, $code:expr $(,)?) => {
        if !($invariant) {
            return Err($crate::errors::fail($code));
        }
    };
}
pub(crate) use check;

/// `require_keys_eq!(left, right, code)` through `fail_keys`: the same error, code, keys and logged origin.
macro_rules! check_keys_eq {
    ($left:expr, $right:expr, $code:expr $(,)?) => {{
        let (left, right): (Pubkey, Pubkey) = ($left, $right);
        if left != right {
            return Err($crate::errors::fail_keys($code, left, right));
        }
    }};
}
pub(crate) use check_keys_eq;

#[cfg(test)]
mod tests {
    use super::*;

    use CardMarginError as E;
    const C: CardMarginError = E::WrongLegacyAccount;

    // Each pair runs our macro and Anchor's on one line, so `line!()` and `fail`'s caller name the same line. The code is
    // written as a path, as the program writes it: Anchor's macros read a single token as a variant of their own errors.
    #[rustfmt::skip]
    const INVARIANT: [fn(bool) -> Result<()>; 2] = [|ok| { check!(ok, E::WrongLegacyAccount); Ok(()) }, |ok| { require!(ok, E::WrongLegacyAccount); Ok(()) }];
    #[rustfmt::skip]
    const KEYS: [fn(Pubkey, Pubkey) -> Result<()>; 2] = [|l, r| { check_keys_eq!(l, r, E::WrongLegacyAccount); Ok(()) }, |l, r| { require_keys_eq!(l, r, E::WrongLegacyAccount); Ok(()) }];

    #[test]
    fn check_returns_what_require_returns_at_the_same_place() {
        let [ours, anchors] = INVARIANT;
        assert!(ours(true).is_ok() && anchors(true).is_ok());
        let (ours, anchors) = (
            format!("{:?}", ours(false)),
            format!("{:?}", anchors(false)),
        );
        assert_eq!(ours, anchors);
        assert!(ours.contains("errors.rs"), "{ours}");
    }

    #[test]
    fn check_keys_eq_returns_what_require_keys_eq_returns_at_the_same_place() {
        let [ours, anchors] = KEYS;
        let (a, b) = (Pubkey::new_unique(), Pubkey::new_unique());
        assert!(ours(a, a).is_ok() && anchors(a, a).is_ok());
        let (ours, anchors) = (format!("{:?}", ours(a, b)), format!("{:?}", anchors(a, b)));
        assert_eq!(
            ours, anchors,
            "the same error, origin and keys in the same order"
        );
        assert!(ours.contains("errors.rs"), "{ours}");
    }

    /// Each pair is built on one line, so `error!`'s `line!()` and `fail`'s caller are the same line.
    #[test]
    fn fail_builds_what_error_builds_at_the_same_place() {
        let k = (Pubkey::new_unique(), Pubkey::new_unique());
        let (ours, anchors) = (fail(C), error!(C));
        assert_eq!(format!("{ours:?}"), format!("{anchors:?}"));
        let (ours, anchors) = (fail_keys(C, k.0, k.1), error!(C).with_pubkeys(k));
        assert_eq!(format!("{ours:?}"), format!("{anchors:?}"));
    }
}
