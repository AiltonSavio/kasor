use crate::engine::{self, SettleParts};
use crate::errors::{check, check_keys_eq, CardMarginError};
use crate::pnft_asset::{
    close_custody_token, read_named_rule_set, require_exit_rule_set, require_held_by,
    require_plain_wallet, require_usable_destination, TransferV1, AUTH_RULES, TOKEN_METADATA,
};
use crate::quote::{policy_rent_destination, QuoteArgs, PNFT_SETTLE_MEMO_MAX_LEN};
use crate::state::{Config, Loan, CONFIG_SEED, CUSTODY_SEED, LOAN_SEED, STANDARD_PNFT};
use crate::tokens::{claim_authority, pool_authority};
use anchor_lang::prelude::*;
use anchor_lang::solana_program::sysvar::instructions as instructions_sysvar;
use anchor_spl::associated_token::{get_associated_token_address, AssociatedToken};
use anchor_spl::token::{Mint, Token, TokenAccount};

const MEMO_PROGRAM: Pubkey = pubkey!("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

#[derive(Accounts)]
pub struct SettlePnft<'info> {
    /// The Player, or anyone after the Deadline. Pays nothing and receives nothing here unless it is also the `payer`,
    /// which a stranger's Settle requires.
    #[account(mut)]
    pub caller: Signer<'info>,
    /// A plain wallet that signs the transfer, pays for what it creates (the receipt account, the destination's token
    /// account and TokenRecord) and receives what closes (the receipt account's rent, the Custody's TokenRecord refund).
    /// The caller may be the payer; a Player's own Settle may name another wallet, a stranger's must not.
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(
        mut,
        close = player,
        seeds = [LOAN_SEED, card.key().as_ref()],
        bump = loan.bump,
        has_one = player,
    )]
    pub loan: Box<Account<'info, Loan>>,
    /// CHECK: the Loan's Player; it only receives the Loan's rent.
    #[account(mut)]
    pub player: UncheckedAccount<'info>,
    /// CHECK: holds no data; the pNFT's holder, the seller of the Quote and the owner of `receipt`.
    #[account(seeds = [CUSTODY_SEED, card.key().as_ref()], bump = loan.custody_bump)]
    pub custody: UncheckedAccount<'info>,
    /// CHECK: the pNFT's mint, the Quote's asset.
    pub card: UncheckedAccount<'info>,
    /// CHECK: the mint's Metadata, checked by the handler.
    #[account(mut)]
    pub metadata: UncheckedAccount<'info>,
    /// CHECK: the mint's MasterEdition; Token Metadata checks it.
    pub edition: UncheckedAccount<'info>,
    /// CHECK: the Custody's token account of the mint, checked by the handler; closed here.
    #[account(mut)]
    pub custody_token: UncheckedAccount<'info>,
    /// CHECK: the Custody's TokenRecord; Token Metadata checks it and closes it.
    #[account(mut)]
    pub custody_record: UncheckedAccount<'info>,
    /// CHECK: must be the destination the Quote names.
    pub destination_owner: UncheckedAccount<'info>,
    /// CHECK: the destination's token account of the mint, checked by the handler; created by the payer when absent.
    #[account(mut)]
    pub destination_token: UncheckedAccount<'info>,
    /// CHECK: the destination's TokenRecord; Token Metadata creates it.
    #[account(mut)]
    pub destination_record: UncheckedAccount<'info>,
    /// CHECK: the rule set the Metadata names, or absent when it names none.
    pub rule_set: Option<UncheckedAccount<'info>>,
    /// CHECK: must be the rent destination in the policy (bytes 1676..1708), read here at every sale.
    #[account(mut)]
    pub rent_destination: UncheckedAccount<'info>,
    /// CHECK: the Custody's USDC account, the receipt; created below when missing.
    #[account(
        mut,
        address = get_associated_token_address(&custody.key(), &config.usdc_mint) @ CardMarginError::WrongCustodyToken,
    )]
    pub receipt: UncheckedAccount<'info>,
    #[account(
        mut,
        address = get_associated_token_address(&pool_authority(config.pool_bump)?, &config.usdc_mint) @ CardMarginError::WrongPoolToken,
        constraint = pool_token.owner == pool_authority(config.pool_bump)? @ CardMarginError::WrongPoolToken,
    )]
    pub pool_token: Box<Account<'info, TokenAccount>>,
    /// CHECK: where the Player's share goes when the Player settles; read only on that path.
    #[account(mut)]
    pub player_destination: Option<UncheckedAccount<'info>>,
    /// CHECK: the Player's Claim account; receives the Player's share when anyone else settles.
    #[account(
        mut,
        address = get_associated_token_address(&claim_authority(&loan.player).0, &config.usdc_mint) @ CardMarginError::WrongClaimToken,
    )]
    pub claim_token: UncheckedAccount<'info>,
    #[account(address = config.usdc_mint @ CardMarginError::WrongMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    /// CHECK: `cc_buyback`'s policy account; read here for the rent destination and by `cc_buyback`.
    #[account(address = config.cc_policy @ CardMarginError::PolicyAddressMismatch)]
    pub cc_policy: UncheckedAccount<'info>,
    /// CHECK: `cc_buyback` checks it against its lane.
    #[account(mut)]
    pub treasury_token: UncheckedAccount<'info>,
    /// CHECK: `cc_buyback` creates and checks it.
    #[account(mut)]
    pub quote_marker: UncheckedAccount<'info>,
    /// CHECK: `cc_buyback` checks it.
    #[account(mut)]
    pub rent_vault: UncheckedAccount<'info>,
    /// CHECK: the instructions sysvar.
    #[account(address = instructions_sysvar::ID @ CardMarginError::NotInstructionsSysvar)]
    pub instructions: UncheckedAccount<'info>,
    /// CHECK: the memo program.
    #[account(address = MEMO_PROGRAM @ CardMarginError::WrongMemoProgram)]
    pub memo_program: UncheckedAccount<'info>,
    /// CHECK: the `cc_buyback` program of the Config.
    #[account(address = config.cc_program @ CardMarginError::WrongCcProgram)]
    pub cc_program: UncheckedAccount<'info>,
    /// CHECK: Token Metadata.
    #[account(address = TOKEN_METADATA @ CardMarginError::WrongTokenMetadataProgram)]
    pub token_metadata_program: UncheckedAccount<'info>,
    /// CHECK: Auth Rules.
    #[account(address = AUTH_RULES @ CardMarginError::WrongAuthRulesProgram)]
    pub auth_rules_program: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
    /// CHECK: the instructions sysvar, for `TransferV1`.
    #[account(address = instructions_sysvar::ID @ CardMarginError::NotInstructionsSysvar)]
    pub sysvar_instructions: UncheckedAccount<'info>,
}

pub fn settle_pnft_handler(
    ctx: Context<SettlePnft>,
    expected_loan_number: u64,
    quote: QuoteArgs,
) -> Result<()> {
    let a = &ctx.accounts;
    engine::require_standard(&a.loan, STANDARD_PNFT)?;
    require_plain_wallet(&a.payer)?;
    if a.caller.key() != a.loan.player {
        check_keys_eq!(
            a.payer.key(),
            a.caller.key(),
            CardMarginError::PayerNotCaller
        );
    }
    check!(
        quote.memo.len() <= PNFT_SETTLE_MEMO_MAX_LEN,
        CardMarginError::MemoTooLong
    );
    let check = engine::check_settle(
        &a.loan,
        expected_loan_number,
        &a.caller.key(),
        &a.destination_owner.key(),
        &quote,
    )?;
    let mint = a.card.key();
    let named = read_named_rule_set(&a.card, &a.metadata)?;
    let rule_set = a.rule_set.as_ref().map(|r| r.to_account_info());
    require_exit_rule_set(named, rule_set.as_ref())?;
    require_held_by(
        &a.custody_token,
        &mint,
        &a.custody.key(),
        CardMarginError::PnftNotInCustody,
    )?;
    require_usable_destination(
        &a.destination_token,
        &a.destination_record,
        &mint,
        &a.destination_owner.key(),
        CardMarginError::WrongDestinationToken,
    )?;
    // The close is paid to the account the policy names now; a Collector Crypt change of the policy is picked up at the
    // next sale.
    check_keys_eq!(
        policy_rent_destination(&a.cc_policy, &a.config.cc_program)?,
        a.rent_destination.key(),
        CardMarginError::WrongRentDestination
    );

    let parts = SettleParts {
        caller: a.caller.to_account_info(),
        receipt_payer: a.payer.to_account_info(),
        receipt_refund: a.payer.to_account_info(),
        custody: a.custody.to_account_info(),
        custody_token: a.receipt.to_account_info(),
        pool_token: a.pool_token.to_account_info(),
        player_destination: a
            .player_destination
            .as_ref()
            .map(|account| account.to_account_info()),
        claim_token: a.claim_token.to_account_info(),
        usdc_mint: a.usdc_mint.to_account_info(),
        usdc_decimals: a.usdc_mint.decimals,
        cc_policy: a.cc_policy.to_account_info(),
        destination_owner: a.destination_owner.to_account_info(),
        treasury_token: a.treasury_token.to_account_info(),
        quote_marker: a.quote_marker.to_account_info(),
        rent_vault: a.rent_vault.to_account_info(),
        instructions: a.instructions.to_account_info(),
        memo_program: a.memo_program.to_account_info(),
        cc_program: a.cc_program.to_account_info(),
        token_program: a.token_program.to_account_info(),
        associated_token_program: a.associated_token_program.to_account_info(),
        system_program: a.system_program.to_account_info(),
        card: a.card.to_account_info(),
    };
    let before = engine::prepare_receipt(&parts)?;

    let seeds: &[&[u8]] = &[CUSTODY_SEED, mint.as_ref(), &[a.loan.custody_bump]];
    TransferV1 {
        token: &a.custody_token,
        token_owner: &a.custody,
        destination_token: &a.destination_token,
        destination_owner: &a.destination_owner,
        mint: &a.card,
        metadata: &a.metadata,
        edition: &a.edition,
        owner_record: &a.custody_record,
        destination_record: &a.destination_record,
        authority: &a.custody,
        payer: &a.payer,
        system_program: &a.system_program,
        sysvar_instructions: &a.sysvar_instructions,
        token_program: &a.token_program,
        associated_token_program: &a.associated_token_program,
        auth_rules_program: &a.auth_rules_program,
        token_metadata_program: &a.token_metadata_program,
        rule_set: rule_set.as_ref(),
    }
    .invoke(&[seeds])?;
    close_custody_token(
        &a.token_program,
        &a.custody_token,
        &a.rent_destination,
        &a.custody,
        seeds,
    )?;
    engine::finish_settle(
        &parts,
        &mut ctx.accounts.config,
        &ctx.accounts.loan,
        &quote,
        &check,
        before,
        seeds,
    )
}
