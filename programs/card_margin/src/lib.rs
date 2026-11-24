use anchor_lang::prelude::*;

pub mod core_asset;
pub mod engine;
pub mod errors;
pub mod events;
pub mod instructions;
pub mod quote;
pub mod rules;
pub mod state;
pub mod tokens;

use instructions::*;
use quote::QuoteArgs;
use state::Limits;

declare_id!("DApmD54mytd2rJ8G3Yj9bBj8fw14Acqp1NMq11BwjfTh");

#[program]
pub mod card_margin {
    use super::*;

    pub fn initialize(ctx: Context<Initialize>, attestor: Pubkey, limits: Limits) -> Result<()> {
        instructions::initialize::initialize_handler(ctx, attestor, limits)
    }

    pub fn update_config(
        ctx: Context<UpdateConfig>,
        attestor: Pubkey,
        limits: Limits,
    ) -> Result<()> {
        instructions::update_config::update_config_handler(ctx, attestor, limits)
    }

    pub fn migrate_config(ctx: Context<MigrateConfig>) -> Result<()> {
        instructions::migrate_config::migrate_config_handler(ctx)
    }

    pub fn set_treasury(ctx: Context<SetTreasury>) -> Result<()> {
        instructions::set_treasury::set_treasury_handler(ctx)
    }

    pub fn repay_forfeited(
        ctx: Context<RepayForfeited>,
        amount: u64,
        expected_unpaid: u64,
    ) -> Result<()> {
        instructions::repay_forfeited::repay_forfeited_handler(ctx, amount, expected_unpaid)
    }

    pub fn set_paused(ctx: Context<SetPaused>, paused: bool) -> Result<()> {
        instructions::set_paused::set_paused_handler(ctx, paused)
    }

    pub fn deposit_card(ctx: Context<DepositCard>) -> Result<()> {
        instructions::deposit_card::deposit_card_handler(ctx)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn draw(
        ctx: Context<Draw>,
        expected_loan_number: u64,
        terms_version: u8,
        max_fee: u64,
        min_deadline: i64,
        principal: u64,
        quote: QuoteArgs,
        window_end: i64,
        ed25519_ix_index: u16,
    ) -> Result<()> {
        instructions::draw::draw_handler(
            ctx,
            expected_loan_number,
            terms_version,
            max_fee,
            min_deadline,
            principal,
            quote,
            window_end,
            ed25519_ix_index,
        )
    }

    pub fn reclaim(ctx: Context<Reclaim>, expected_loan_number: u64) -> Result<()> {
        instructions::reclaim::reclaim_handler(ctx, expected_loan_number)
    }

    pub fn forfeit(ctx: Context<Forfeit>, expected_loan_number: u64) -> Result<()> {
        instructions::forfeit::forfeit_handler(ctx, expected_loan_number)
    }

    pub fn claim(ctx: Context<Claim>) -> Result<()> {
        instructions::claim::claim_handler(ctx)
    }

    pub fn settle(ctx: Context<Settle>, expected_loan_number: u64, quote: QuoteArgs) -> Result<()> {
        instructions::settle::settle_handler(ctx, expected_loan_number, quote)
    }

    pub fn fund_pool(ctx: Context<FundPool>, amount: u64) -> Result<()> {
        instructions::fund_pool::fund_pool_handler(ctx, amount)
    }

    pub fn withdraw_pool(ctx: Context<WithdrawPool>, amount: u64) -> Result<()> {
        instructions::withdraw_pool::withdraw_pool_handler(ctx, amount)
    }
}
