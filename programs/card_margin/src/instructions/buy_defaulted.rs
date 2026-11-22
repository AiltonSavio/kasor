use crate::core_asset::{Transfer, CORE_PROGRAM};
use crate::errors::CardMarginError;
use crate::events::DefaultSold;
use crate::rules::{sale_price, sale_start};
use crate::state::{
    Config, Loan, LoanState, CONFIG_SEED, CUSTODY_SEED, LOAN_SEED, VERSION_WITHOUT_SALE,
    VERSION_WITH_SALE,
};
use crate::tokens::{claim_authority, pool_authority, read_token_account};
use anchor_lang::prelude::*;
use anchor_spl::associated_token::get_associated_token_address;
use anchor_spl::token::{self, CloseAccount, Mint, Token, TokenAccount, TransferChecked};

#[derive(Accounts)]
pub struct BuyDefaulted<'info> {
    #[account(mut)]
    pub buyer: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(
        mut,
        close = player,
        seeds = [LOAN_SEED, card.key().as_ref()],
        bump = loan.bump,
        has_one = card,
        has_one = player,
    )]
    pub loan: Box<Account<'info, Loan>>,
    /// CHECK: the Loan's Player; it only receives the Loan's rent and the receipt account's.
    #[account(mut)]
    pub player: UncheckedAccount<'info>,
    /// CHECK: holds no data; the Card's holder and the owner of the receipt account.
    #[account(seeds = [CUSTODY_SEED, card.key().as_ref()], bump = loan.custody_bump)]
    pub custody: UncheckedAccount<'info>,
    /// CHECK: the Card named by the Loan.
    #[account(mut)]
    pub card: UncheckedAccount<'info>,
    /// CHECK: the Card's collection; Core checks it in the transfer.
    #[account(mut)]
    pub collection: UncheckedAccount<'info>,
    #[account(
        mut,
        constraint = buyer_token.mint == config.usdc_mint && buyer_token.owner == buyer.key()
            @ CardMarginError::WrongBuyerToken,
    )]
    pub buyer_token: Box<Account<'info, TokenAccount>>,
    #[account(
        mut,
        address = get_associated_token_address(&pool_authority(config.pool_bump)?, &config.usdc_mint)
            @ CardMarginError::WrongPoolToken,
        constraint = pool_token.owner == pool_authority(config.pool_bump)? @ CardMarginError::WrongPoolToken,
    )]
    pub pool_token: Box<Account<'info, TokenAccount>>,
    /// CHECK: the Player's Claim account, the associated USDC account of the Claim authority.
    #[account(
        mut,
        address = get_associated_token_address(&claim_authority(&loan.player).0, &config.usdc_mint)
            @ CardMarginError::WrongClaimToken,
    )]
    pub claim_token: UncheckedAccount<'info>,
    /// CHECK: the Custody's receipt account at its canonical address; it may not exist.
    #[account(
        mut,
        address = get_associated_token_address(&custody.key(), &config.usdc_mint)
            @ CardMarginError::WrongCustodyToken,
    )]
    pub custody_token: UncheckedAccount<'info>,
    #[account(address = config.usdc_mint @ CardMarginError::WrongMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    /// CHECK: the Metaplex Core program.
    #[account(address = CORE_PROGRAM @ CardMarginError::WrongCoreProgram)]
    pub core_program: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

/// Anyone may buy a Card whose Loan was drawn under the version-2 terms once the Default Sale has opened. The buyer pays
/// the Sale Price: the debt to the Pool and the rest to the Player's Claim account, and receives the Card.
pub fn buy_defaulted_handler(
    ctx: Context<BuyDefaulted>,
    expected_loan_number: u64,
    max_price: u64,
) -> Result<()> {
    let a = &ctx.accounts;
    let loan = &a.loan;
    require!(
        loan.loan_number == expected_loan_number,
        CardMarginError::LoanNumberMismatch
    );
    require!(
        loan.state == LoanState::Drawn,
        CardMarginError::LoanNotDrawn
    );
    match loan.version {
        VERSION_WITH_SALE => {}
        VERSION_WITHOUT_SALE => return err!(CardMarginError::DefaultSaleNeedsVersion2),
        _ => return err!(CardMarginError::UnknownLoanVersion),
    }
    let start = sale_start(loan.window_end, loan.drawn_at)?;
    let now = Clock::get()?.unix_timestamp;
    require!(now >= start, CardMarginError::SaleNotOpen);

    let debt = loan
        .principal
        .checked_add(loan.fee)
        .ok_or(CardMarginError::PriceAboveMax)?;
    let price = sale_price(loan.floor, debt, now.saturating_sub(start));
    require!(
        price <= u128::from(max_price),
        CardMarginError::PriceAboveMax
    );
    let price = price as u64;
    let to_player_from_price = price
        .checked_sub(debt)
        .ok_or(CardMarginError::PriceAboveMax)?;

    let card = a.card.key();
    let seeds: &[&[u8]] = &[CUSTODY_SEED, card.as_ref(), &[loan.custody_bump]];
    // A positive receipt balance is moved only into a Claim account that can receive; otherwise it is left exactly as
    // it is, so a Claim account the sale cannot pay into never lets a stranger's deposit stop a sale that owes the
    // Player nothing. An empty receipt account has nothing to move and always closes to the Player.
    let prior = sweep_receipt(a, seeds, claim_can_receive(a))?;
    let to_player = to_player_from_price
        .checked_add(prior)
        .ok_or(CardMarginError::PriceAboveMax)?;
    if to_player_from_price > 0 {
        // The surplus is owed to the Player and must be delivered: a missing, wrong or frozen Claim account fails the sale.
        let claim = read_token_account(&a.claim_token).ok_or(CardMarginError::WrongClaimToken)?;
        require!(
            claim.mint == a.config.usdc_mint && claim.owner == claim_authority(&loan.player).0,
            CardMarginError::WrongClaimToken
        );
    }

    pay_from_buyer(a, &a.pool_token.to_account_info(), debt)?;
    pay_from_buyer(a, &a.claim_token.to_account_info(), to_player_from_price)?;
    Transfer {
        core_program: &a.core_program,
        asset: &a.card,
        collection: &a.collection,
        payer: &a.buyer,
        authority: &a.custody,
        new_owner: &a.buyer,
        system_program: &a.system_program,
    }
    .invoke(&[seeds])?;

    emit!(DefaultSold {
        loan_number: loan.loan_number,
        card,
        player: loan.player,
        buyer: a.buyer.key(),
        price,
        to_pool: debt,
        to_player,
        prior_balance: prior,
    });
    let principal = loan.principal;
    let config = &mut ctx.accounts.config;
    config.outstanding_principal = config
        .outstanding_principal
        .checked_sub(principal)
        .ok_or(CardMarginError::PayoutMismatch)?;
    Ok(())
}

/// Whether the Player's Claim account can receive money now: the canonical account, a token account of the right mint
/// and owner, and not frozen.
fn claim_can_receive(a: &BuyDefaulted) -> bool {
    read_token_account(&a.claim_token).is_some_and(|claim| {
        claim.mint == a.config.usdc_mint
            && claim.owner == claim_authority(&a.loan.player).0
            && !claim.frozen
    })
}

/// Moves whatever the Custody's receipt account holds to the Player's Claim account and closes it to the Player. An
/// absent account is left absent; a frozen one is left alone, because the sale must not depend on it; one holding a
/// balance the Claim account cannot receive is left alone for the same reason. Returns the amount moved.
fn sweep_receipt(a: &BuyDefaulted, seeds: &[&[u8]], claim_can_receive: bool) -> Result<u64> {
    let Some(view) = read_token_account(&a.custody_token) else {
        return Ok(0);
    };
    require!(
        view.mint == a.config.usdc_mint && view.owner == a.custody.key(),
        CardMarginError::WrongCustodyToken
    );
    if view.frozen || (view.amount > 0 && !claim_can_receive) {
        return Ok(0);
    }
    if view.amount > 0 {
        token::transfer_checked(
            CpiContext::new_with_signer(
                a.token_program.to_account_info(),
                TransferChecked {
                    from: a.custody_token.to_account_info(),
                    mint: a.usdc_mint.to_account_info(),
                    to: a.claim_token.to_account_info(),
                    authority: a.custody.to_account_info(),
                },
                &[seeds],
            ),
            view.amount,
            a.usdc_mint.decimals,
        )?;
    }
    token::close_account(CpiContext::new_with_signer(
        a.token_program.to_account_info(),
        CloseAccount {
            account: a.custody_token.to_account_info(),
            destination: a.player.to_account_info(),
            authority: a.custody.to_account_info(),
        },
        &[seeds],
    ))?;
    Ok(view.amount)
}

fn pay_from_buyer<'info>(
    a: &BuyDefaulted<'info>,
    to: &AccountInfo<'info>,
    amount: u64,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    token::transfer_checked(
        CpiContext::new(
            a.token_program.to_account_info(),
            TransferChecked {
                from: a.buyer_token.to_account_info(),
                mint: a.usdc_mint.to_account_info(),
                to: to.clone(),
                authority: a.buyer.to_account_info(),
            },
        ),
        amount,
        a.usdc_mint.decimals,
    )
}
