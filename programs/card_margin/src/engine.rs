//! What every standard of Card shares: Loan numbering, the Draw's checks and accounting, repayment, Settle's eligibility
//! and payout, and forfeiture's eligibility and accounting. The functions take plain values and `AccountInfo`s, never an
//! instruction's `Context`, so a Core instruction and its pNFT twin call the same code and add only their own asset
//! reads and asset transfers. The order of the checks inside each function is the order the instructions had before
//! they were split, and the tests that pin that order (`order_*` cases) must keep passing.
use crate::errors::CardMarginError;
use crate::events::{Forfeited, Settled};
use crate::quote::{
    parse_ed25519_data, policy_signer, quote_digest, QuoteArgs, ED25519_PROGRAM, MEMO_MAX_LEN,
};
use crate::rules::{check_caller_and_price, forfeit_start, payout};
use crate::state::{
    require_known_version, Config, Loan, LoanState, LOAN_VERSION, POOL_SEED, RECOVERY_SECS,
    VERSION_WITHOUT_FORFEIT, VERSION_WITH_FORFEIT,
};
use crate::tokens::{claim_authority, read_token_account};
use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::Instruction;
use anchor_lang::solana_program::program::invoke_signed;
use anchor_lang::solana_program::sysvar::instructions::load_instruction_at_checked;
use anchor_spl::associated_token::{self, get_associated_token_address, Create};
use anchor_spl::token::{self, CloseAccount, Mint, TokenAccount, TransferChecked};

const BPS: u128 = 10_000;
const AUTHORIZE_AND_PAY: [u8; 8] = [196, 1, 233, 204, 98, 232, 22, 54];

// ------------------------------------------------------------------------------------------------ Deposit

/// Numbers a new Loan and writes every field a Deposit sets. `standard` is the asset standard the Loan is for.
#[allow(clippy::too_many_arguments)]
pub fn open_loan(
    config: &mut Config,
    config_key: Pubkey,
    loan: &mut Loan,
    standard: u8,
    bump: u8,
    custody_bump: u8,
    player: Pubkey,
    card: Pubkey,
    now: i64,
) -> Result<()> {
    let loan_number = config.next_loan_number;
    config.next_loan_number = loan_number
        .checked_add(1)
        .ok_or(CardMarginError::SettingOutOfBounds)?;

    loan.version = LOAN_VERSION;
    loan.bump = bump;
    loan.custody_bump = custody_bump;
    loan.state = LoanState::Deposited;
    loan.standard = standard;
    loan.loan_number = loan_number;
    loan.pool = config_key;
    loan.player = player;
    loan.card = card;
    loan.principal = 0;
    loan.fee = 0;
    loan.floor = 0;
    loan.window_end = 0;
    loan.deadline = 0;
    loan.deposited_at = now;
    loan.drawn_at = 0;
    Ok(())
}

/// Each entry point serves one standard of Card; a Loan of any other standard, known or not, is refused first.
pub fn require_standard(loan: &Loan, standard: u8) -> Result<()> {
    require!(
        loan.standard == standard,
        CardMarginError::WrongCardStandard
    );
    Ok(())
}

// ------------------------------------------------------------------------------------------------ Draw

/// What the Player signed and the Attestor co-signed, as the Draw instruction received it.
pub struct DrawRequest {
    pub expected_loan_number: u64,
    pub terms_version: u8,
    pub max_fee: u64,
    pub min_deadline: i64,
    pub principal: u64,
    pub window_end: i64,
}

/// The first checks of a Draw, before the asset is read: the Loan number, the terms version, the Loan's version, paused,
/// the Treasury, and that the Loan is only Deposited.
pub fn precheck_draw(config: &Config, loan: &Loan, request: &DrawRequest) -> Result<()> {
    require!(
        loan.loan_number == request.expected_loan_number,
        CardMarginError::LoanNumberMismatch
    );
    require!(
        request.terms_version == LOAN_VERSION,
        CardMarginError::WrongTermsVersion
    );
    require_known_version(loan.version)?;
    require!(!config.paused, CardMarginError::Paused);
    require!(
        config.treasury != Pubkey::default(),
        CardMarginError::TreasuryNotSet
    );
    require!(
        loan.state == LoanState::Deposited,
        CardMarginError::LoanAlreadyDrawn
    );
    Ok(())
}

/// The Collector Crypt Quote: the policy's signer signed, through an Ed25519 instruction of this transaction, a digest of
/// exactly these terms for this Custody and this Card (the Core asset's address or the pNFT's mint).
pub fn verify_quote(
    config: &Config,
    cc_policy: &AccountInfo,
    instructions: &AccountInfo,
    ed25519_ix_index: u16,
    custody: &Pubkey,
    card: &Pubkey,
    quote: &QuoteArgs,
) -> Result<()> {
    let signer = policy_signer(cc_policy, &config.cc_program)?;
    let verification = load_instruction_at_checked(ed25519_ix_index as usize, instructions)?;
    require_keys_eq!(
        verification.program_id,
        ED25519_PROGRAM,
        CardMarginError::NotAnEd25519Instruction
    );
    let verified = parse_ed25519_data(&verification.data)?;
    require!(
        verified.public_key == signer,
        CardMarginError::QuoteSignerMismatch
    );
    require!(
        quote.memo.len() <= MEMO_MAX_LEN,
        CardMarginError::MemoTooLong
    );
    let digest = quote_digest(&config.cc_program, custody, card, &config.usdc_mint, quote);
    require!(
        verified.message == digest,
        CardMarginError::QuoteMessageMismatch
    );
    Ok(())
}

/// The numbers a Draw settles on.
pub struct DrawPlan {
    pub fee: u64,
    pub deadline: i64,
    pub outstanding: u64,
    pub now: i64,
}

/// The rest of a Draw's checks, after the Quote's signature: the Quote's expiry, the window and Deadline arithmetic,
/// `min_deadline`, the draw, share and loan limits, the total cap (open plus forfeited principal) and the fee ceiling.
pub fn plan_draw(config: &Config, request: &DrawRequest, quote: &QuoteArgs) -> Result<DrawPlan> {
    let now = Clock::get()?.unix_timestamp;
    require!(quote.expires_at > now, CardMarginError::QuoteExpired);

    let limits = &config.limits;
    let latest_window_end = now
        .checked_add(limits.max_window_secs)
        .ok_or(CardMarginError::WindowEndOutOfBounds)?;
    require!(
        request.window_end > now && request.window_end <= latest_window_end,
        CardMarginError::WindowEndOutOfBounds
    );
    let window_deadline = request
        .window_end
        .checked_sub(limits.window_buffer_secs)
        .ok_or(CardMarginError::TooLittleTimeLeft)?;
    require!(
        window_deadline
            .checked_sub(now)
            .is_some_and(|left| left >= limits.min_time_left_secs),
        CardMarginError::TooLittleTimeLeft
    );
    let deadline = match limits.longest_loan_secs {
        Some(secs) => window_deadline.min(
            now.checked_add(secs)
                .ok_or(CardMarginError::WindowEndOutOfBounds)?,
        ),
        None => window_deadline,
    };

    require!(
        deadline >= request.min_deadline,
        CardMarginError::DeadlineBelowMin
    );

    require!(
        request.principal >= limits.min_draw,
        CardMarginError::BelowSmallestDraw
    );
    let share_limit = u128::from(quote.price)
        .checked_mul(u128::from(limits.max_draw_bps))
        .and_then(|value| value.checked_div(BPS))
        .ok_or(CardMarginError::AboveShareLimit)?;
    require!(
        u128::from(request.principal) <= share_limit,
        CardMarginError::AboveShareLimit
    );
    require!(
        request.principal <= limits.max_loan,
        CardMarginError::AboveLoanCap
    );
    let outstanding = config
        .outstanding_principal
        .checked_add(request.principal)
        .ok_or(CardMarginError::AboveTotalCap)?;
    // Forfeited principal counts against the cap until the admin pays it back; only the open principal is stored.
    require!(
        outstanding
            .checked_add(config.forfeited_unpaid)
            .is_some_and(|total| total <= limits.max_outstanding),
        CardMarginError::AboveTotalCap
    );
    let fee = u128::from(request.principal)
        .checked_mul(u128::from(limits.fee_bps))
        .ok_or(CardMarginError::AboveLoanCap)?
        .div_ceil(BPS);
    let fee = u64::try_from(fee).map_err(|_| CardMarginError::AboveLoanCap)?;
    require!(fee <= request.max_fee, CardMarginError::FeeAboveMax);
    Ok(DrawPlan {
        fee,
        deadline,
        outstanding,
        now,
    })
}

/// The accounts a Draw pays through.
pub struct LendParts<'info> {
    pub associated_token_program: AccountInfo<'info>,
    pub player: AccountInfo<'info>,
    pub claim_token: AccountInfo<'info>,
    pub claim_authority: AccountInfo<'info>,
    pub usdc_mint: AccountInfo<'info>,
    pub usdc_decimals: u8,
    pub system_program: AccountInfo<'info>,
    pub token_program: AccountInfo<'info>,
    pub pool_token: AccountInfo<'info>,
    pub pool_authority: AccountInfo<'info>,
    pub player_token: AccountInfo<'info>,
}

/// Creates the Player's Claim account when missing (the Player pays) and moves the principal from the Pool to the Player.
pub fn lend(p: &LendParts<'_>, pool_bump: u8, principal: u64) -> Result<()> {
    associated_token::create_idempotent(CpiContext::new(
        p.associated_token_program.clone(),
        Create {
            payer: p.player.clone(),
            associated_token: p.claim_token.clone(),
            authority: p.claim_authority.clone(),
            mint: p.usdc_mint.clone(),
            system_program: p.system_program.clone(),
            token_program: p.token_program.clone(),
        },
    ))?;
    let seeds: &[&[u8]] = &[POOL_SEED, &[pool_bump]];
    token::transfer_checked(
        CpiContext::new_with_signer(
            p.token_program.clone(),
            TransferChecked {
                from: p.pool_token.clone(),
                mint: p.usdc_mint.clone(),
                to: p.player_token.clone(),
                authority: p.pool_authority.clone(),
            },
            &[seeds],
        ),
        principal,
        p.usdc_decimals,
    )
}

/// Writes the Drawn Loan and the open total.
pub fn apply_draw(
    loan: &mut Loan,
    config: &mut Config,
    request: &DrawRequest,
    quote: &QuoteArgs,
    plan: &DrawPlan,
) {
    loan.version = LOAN_VERSION;
    loan.state = LoanState::Drawn;
    loan.principal = request.principal;
    loan.fee = plan.fee;
    loan.floor = quote.price;
    loan.window_end = request.window_end;
    loan.deadline = plan.deadline;
    loan.drawn_at = plan.now;
    loan.recovery_at = request.window_end.saturating_sub(RECOVERY_SECS);
    config.outstanding_principal = plan.outstanding;
}

// ------------------------------------------------------------------------------------------------ Reclaim

/// The accounts of a repayment, with the checks the Reclaim made on them.
pub struct RepayParts<'a, 'info> {
    pub player: AccountInfo<'info>,
    pub player_token: &'a Account<'info, TokenAccount>,
    pub pool_token: &'a Account<'info, TokenAccount>,
    pub usdc_mint: &'a Account<'info, Mint>,
    pub token_program: AccountInfo<'info>,
}

/// The Player pays principal plus fee into the Pool and the open total falls by the principal; returns what was paid.
pub fn repay(config: &mut Config, loan: &Loan, p: &RepayParts) -> Result<u64> {
    require_keys_eq!(
        p.usdc_mint.key(),
        config.usdc_mint,
        CardMarginError::WrongMint
    );
    let pool_authority =
        Pubkey::create_program_address(&[POOL_SEED, &[config.pool_bump]], &crate::ID)
            .map_err(|_| CardMarginError::WrongPoolToken)?;
    require_keys_eq!(
        p.pool_token.key(),
        get_associated_token_address(&pool_authority, &config.usdc_mint),
        CardMarginError::WrongPoolToken
    );
    require!(
        p.player_token.mint == config.usdc_mint && p.player_token.owner == p.player.key(),
        CardMarginError::WrongPlayerToken
    );
    let debt = loan
        .principal
        .checked_add(loan.fee)
        .ok_or(CardMarginError::AboveLoanCap)?;
    token::transfer_checked(
        CpiContext::new(
            p.token_program.clone(),
            TransferChecked {
                from: p.player_token.to_account_info(),
                mint: p.usdc_mint.to_account_info(),
                to: p.pool_token.to_account_info(),
                authority: p.player.clone(),
            },
        ),
        debt,
        p.usdc_mint.decimals,
    )?;
    config.outstanding_principal = config
        .outstanding_principal
        .checked_sub(loan.principal)
        .ok_or(CardMarginError::AboveTotalCap)?;
    Ok(debt)
}

// ------------------------------------------------------------------------------------------------ Settle

/// What Settle's first checks establish.
pub struct SettleCheck {
    pub debt: u64,
    pub by_player: bool,
}

/// Settle's eligibility, in order: the Loan number, the version, that the Loan is Drawn, the debt, who may settle at what
/// price and when, and the destination the Quote names.
pub fn check_settle(
    loan: &Loan,
    expected_loan_number: u64,
    caller: &Pubkey,
    destination_owner: &Pubkey,
    quote: &QuoteArgs,
) -> Result<SettleCheck> {
    require!(
        loan.loan_number == expected_loan_number,
        CardMarginError::LoanNumberMismatch
    );
    require_known_version(loan.version)?;
    require!(
        loan.state == LoanState::Drawn,
        CardMarginError::LoanNotDrawn
    );
    let debt = loan
        .principal
        .checked_add(loan.fee)
        .ok_or(CardMarginError::PriceDoesNotCoverDebt)?;
    let by_player = *caller == loan.player;
    check_caller_and_price(
        by_player,
        Clock::get()?.unix_timestamp,
        loan.deadline,
        loan.recovery_at,
        quote.price,
        debt,
        loan.floor,
    )?;
    require_keys_eq!(
        *destination_owner,
        quote.destination_owner,
        CardMarginError::WrongDestination
    );
    Ok(SettleCheck { debt, by_player })
}

/// The accounts a Settle's payment and payout run through.
pub struct SettleParts<'info> {
    pub caller: AccountInfo<'info>,
    /// Pays for the receipt account when it has to be created.
    pub receipt_payer: AccountInfo<'info>,
    /// Receives the receipt account's rent when it is closed.
    pub receipt_refund: AccountInfo<'info>,
    pub custody: AccountInfo<'info>,
    pub custody_token: AccountInfo<'info>,
    pub pool_token: AccountInfo<'info>,
    pub player_destination: Option<AccountInfo<'info>>,
    pub claim_token: AccountInfo<'info>,
    pub usdc_mint: AccountInfo<'info>,
    pub usdc_decimals: u8,
    pub cc_policy: AccountInfo<'info>,
    pub destination_owner: AccountInfo<'info>,
    pub treasury_token: AccountInfo<'info>,
    pub quote_marker: AccountInfo<'info>,
    pub rent_vault: AccountInfo<'info>,
    pub instructions: AccountInfo<'info>,
    pub memo_program: AccountInfo<'info>,
    pub cc_program: AccountInfo<'info>,
    pub token_program: AccountInfo<'info>,
    pub associated_token_program: AccountInfo<'info>,
    pub system_program: AccountInfo<'info>,
    /// The Card named in the Quote: the Core asset's address or the pNFT's mint.
    pub card: AccountInfo<'info>,
}

fn custody_balance(account: &AccountInfo) -> Result<u64> {
    let view = read_token_account(account).ok_or(CardMarginError::WrongCustodyToken)?;
    Ok(view.amount)
}

/// Creates the Custody's USDC account when missing and returns its balance before the sale.
pub fn prepare_receipt(p: &SettleParts) -> Result<u64> {
    associated_token::create_idempotent(CpiContext::new(
        p.associated_token_program.clone(),
        Create {
            payer: p.receipt_payer.clone(),
            associated_token: p.custody_token.clone(),
            authority: p.custody.clone(),
            mint: p.usdc_mint.clone(),
            system_program: p.system_program.clone(),
            token_program: p.token_program.clone(),
        },
    ))?;
    custody_balance(&p.custody_token)
}

/// After the asset has left: `cc_buyback::authorize_and_pay` with the Custody as the seller, then the payout (the debt
/// to the Pool, the rest to the Player's side), the close of the Custody's USDC account to `receipt_refund` (the caller
/// in a Core Settle, the payer in a pNFT Settle), the event and the open total.
#[allow(clippy::too_many_arguments)]
pub fn finish_settle(
    p: &SettleParts<'_>,
    config: &mut Config,
    loan: &Loan,
    quote: &QuoteArgs,
    check: &SettleCheck,
    before: u64,
    seeds: &[&[u8]],
) -> Result<()> {
    authorize_and_pay(p, quote, seeds)?;

    let after = custody_balance(&p.custody_token)?;
    let paid = payout(before, after, quote.price, check.debt)?;
    pay_from_custody(p, &p.pool_token, paid.to_pool, seeds)?;
    if paid.to_player_side > 0 {
        let to = player_side(p, config, loan, check.by_player)?;
        pay_from_custody(p, &to, paid.to_player_side, seeds)?;
    }
    token::close_account(CpiContext::new_with_signer(
        p.token_program.clone(),
        CloseAccount {
            account: p.custody_token.clone(),
            destination: p.receipt_refund.clone(),
            authority: p.custody.clone(),
        },
        &[seeds],
    ))?;

    emit!(Settled {
        loan_number: loan.loan_number,
        card: p.card.key(),
        player: loan.player,
        caller: p.caller.key(),
        price: quote.price,
        to_pool: paid.to_pool,
        to_player: paid.to_player_side,
        prior_balance: paid.prior_balance,
        to_claim: !check.by_player,
    });
    config.outstanding_principal = config
        .outstanding_principal
        .checked_sub(loan.principal)
        .ok_or(CardMarginError::PayoutMismatch)?;
    Ok(())
}

/// Where the Player's share goes. The Player settles into an account they pass, which must be theirs; anyone else's
/// Settle pays the Player's Claim account and reads nothing the Player controls.
fn player_side<'info>(
    p: &SettleParts<'info>,
    config: &Config,
    loan: &Loan,
    by_player: bool,
) -> Result<AccountInfo<'info>> {
    if by_player {
        let destination = p
            .player_destination
            .as_ref()
            .ok_or(CardMarginError::PlayerDestinationMissing)?;
        let view =
            read_token_account(destination).ok_or(CardMarginError::WrongPlayerDestination)?;
        require!(
            view.mint == config.usdc_mint
                && view.owner == loan.player
                && destination.key() != p.custody_token.key(),
            CardMarginError::WrongPlayerDestination
        );
        Ok(destination.clone())
    } else {
        let view = read_token_account(&p.claim_token).ok_or(CardMarginError::WrongClaimToken)?;
        require!(
            view.mint == config.usdc_mint && view.owner == claim_authority(&loan.player).0,
            CardMarginError::WrongClaimToken
        );
        Ok(p.claim_token.clone())
    }
}

fn pay_from_custody<'info>(
    p: &SettleParts<'info>,
    to: &AccountInfo<'info>,
    amount: u64,
    seeds: &[&[u8]],
) -> Result<()> {
    token::transfer_checked(
        CpiContext::new_with_signer(
            p.token_program.clone(),
            TransferChecked {
                from: p.custody_token.clone(),
                mint: p.usdc_mint.clone(),
                to: to.clone(),
                authority: p.custody.clone(),
            },
            &[seeds],
        ),
        amount,
        p.usdc_decimals,
    )
}

/// `cc_buyback::authorize_and_pay` with the Custody as the seller. The asset's transfer before it and this call are both
/// direct children of the instruction, which is what `cc_buyback` requires; its Ed25519 instruction is at the top level.
fn authorize_and_pay(p: &SettleParts<'_>, quote: &QuoteArgs, seeds: &[&[u8]]) -> Result<()> {
    let mut data = AUTHORIZE_AND_PAY.to_vec();
    data.extend_from_slice(&quote.price.to_le_bytes());
    data.extend_from_slice(&quote.quote_id.to_le_bytes());
    data.extend_from_slice(&quote.expires_at.to_le_bytes());
    quote.memo.serialize(&mut data)?;
    let meta = |info: &AccountInfo, writable: bool, signer: bool| AccountMeta {
        pubkey: info.key(),
        is_signer: signer,
        is_writable: writable,
    };
    let infos = [
        p.cc_policy.clone(),
        p.custody.clone(),
        p.card.clone(),
        p.destination_owner.clone(),
        p.treasury_token.clone(),
        p.custody_token.clone(),
        p.usdc_mint.clone(),
        p.instructions.clone(),
        p.quote_marker.clone(),
        p.rent_vault.clone(),
        p.system_program.clone(),
        p.token_program.clone(),
        p.memo_program.clone(),
        p.cc_program.clone(),
    ];
    let writable = [
        false, false, false, false, true, true, false, false, true, true, false, false, false,
    ];
    let signers = [false, true];
    let accounts = infos[..13]
        .iter()
        .enumerate()
        .map(|(i, info)| {
            meta(
                info,
                writable.get(i).copied().unwrap_or(false),
                signers.get(i).copied().unwrap_or(false),
            )
        })
        .collect();
    let ix = Instruction {
        program_id: p.cc_program.key(),
        accounts,
        data,
    };
    invoke_signed(&ix, &infos, &[seeds])?;
    Ok(())
}

// ------------------------------------------------------------------------------------------------ Forfeit

/// Forfeiture's eligibility, in order: the Loan number, that the Loan is Drawn, its version (only the forfeitable one),
/// that a Treasury is set, and that the opening time has come.
pub fn check_forfeit(config: &Config, loan: &Loan, expected_loan_number: u64) -> Result<()> {
    require!(
        loan.loan_number == expected_loan_number,
        CardMarginError::LoanNumberMismatch
    );
    require!(
        loan.state == LoanState::Drawn,
        CardMarginError::LoanNotDrawn
    );
    match loan.version {
        VERSION_WITH_FORFEIT => {}
        VERSION_WITHOUT_FORFEIT => return err!(CardMarginError::ForfeitNeedsVersion3),
        _ => return err!(CardMarginError::UnknownLoanVersion),
    }
    // `draw` refuses while the Treasury is unset, so a Drawn version 3 Loan implies one; checked here too, because the
    // `address` constraint on the treasury account would otherwise accept the all-zero address as the recipient.
    require!(
        config.treasury != Pubkey::default(),
        CardMarginError::TreasuryNotSet
    );
    let start = forfeit_start(loan.window_end, loan.drawn_at)?;
    let now = Clock::get()?.unix_timestamp;
    require!(now >= start, CardMarginError::ForfeitNotOpen);
    Ok(())
}

/// The accounts a forfeiture's receipt sweep runs through.
pub struct SweepParts<'info> {
    pub custody: AccountInfo<'info>,
    pub custody_token: AccountInfo<'info>,
    pub claim_token: AccountInfo<'info>,
    pub usdc_mint: AccountInfo<'info>,
    pub usdc_decimals: u8,
    pub token_program: AccountInfo<'info>,
    pub caller: AccountInfo<'info>,
}

/// Whether the Player's Claim account can receive money now: the canonical account, a token account of the right mint
/// and owner, and not frozen.
pub fn claim_can_receive(config: &Config, loan: &Loan, claim_token: &AccountInfo) -> bool {
    read_token_account(claim_token).is_some_and(|claim| {
        claim.mint == config.usdc_mint
            && claim.owner == claim_authority(&loan.player).0
            && !claim.frozen
    })
}

/// Moves whatever the Custody's receipt account holds to the Player's Claim account and closes it to the caller, as Settle
/// does: no call into another program ever credits the Player's wallet, so a Player whose wallet address has become an
/// executable account cannot make a forfeiture fail (the runtime does not copy such an account's balance back after a
/// call). The Loan's own rent still goes to the Player, by Anchor's `close`. An absent account is left absent; a frozen
/// one is left alone, because a forfeiture must not depend on it; one holding a balance the Claim account cannot receive
/// is left alone for the same reason. Returns what the account held and what was moved.
pub fn sweep_receipt(
    p: &SweepParts<'_>,
    config: &Config,
    seeds: &[&[u8]],
    claim_can_receive: bool,
) -> Result<(u64, u64)> {
    let Some(view) = read_token_account(&p.custody_token) else {
        return Ok((0, 0));
    };
    require!(
        view.mint == config.usdc_mint && view.owner == p.custody.key(),
        CardMarginError::WrongCustodyToken
    );
    if view.frozen || (view.amount > 0 && !claim_can_receive) {
        return Ok((view.amount, 0));
    }
    if view.amount > 0 {
        token::transfer_checked(
            CpiContext::new_with_signer(
                p.token_program.clone(),
                TransferChecked {
                    from: p.custody_token.clone(),
                    mint: p.usdc_mint.clone(),
                    to: p.claim_token.clone(),
                    authority: p.custody.clone(),
                },
                &[seeds],
            ),
            view.amount,
            p.usdc_decimals,
        )?;
    }
    token::close_account(CpiContext::new_with_signer(
        p.token_program.clone(),
        CloseAccount {
            account: p.custody_token.clone(),
            destination: p.caller.clone(),
            authority: p.custody.clone(),
        },
        &[seeds],
    ))?;
    Ok((view.amount, view.amount))
}

/// After the asset has gone to the Treasury: the event, then the principal moves from the open total to the forfeited
/// total.
#[allow(clippy::too_many_arguments)]
pub fn finish_forfeit(
    config: &mut Config,
    loan: &Loan,
    card: Pubkey,
    caller: Pubkey,
    treasury: Pubkey,
    receipt_balance: u64,
    receipt_swept: u64,
) -> Result<()> {
    emit!(Forfeited {
        loan_number: loan.loan_number,
        card,
        player: loan.player,
        caller,
        treasury,
        principal: loan.principal,
        fee: loan.fee,
        receipt_balance,
        receipt_swept,
    });
    config.outstanding_principal = config
        .outstanding_principal
        .checked_sub(loan.principal)
        .ok_or(CardMarginError::PayoutMismatch)?;
    config.forfeited_unpaid = config
        .forfeited_unpaid
        .checked_add(loan.principal)
        .ok_or(CardMarginError::PayoutMismatch)?;
    Ok(())
}
