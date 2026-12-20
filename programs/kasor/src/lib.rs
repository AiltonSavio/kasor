// Measurement only: a program change.
use anchor_lang::prelude::*;

pub mod compressed_asset;
pub mod core_asset;
pub mod engine;
pub mod errors;
pub mod events;
pub mod instructions;
pub mod legacy_asset;
pub mod loader_state;
pub mod pack_message;
pub mod pnft_asset;
pub mod quote;
pub mod rules;
pub mod state;
pub mod tokens;

use compressed_asset::{CompressedLeaf, LeafNow};
use instructions::*;
use quote::{QuoteArgs, SaleQuote};
use state::{Limits, SplitSettings, SplitTerms};

declare_id!("DApmD54mytd2rJ8G3Yj9bBj8fw14Acqp1NMq11BwjfTh");

#[program]
pub mod kasor {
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

    pub fn deposit_pnft(ctx: Context<DepositPnft>) -> Result<()> {
        instructions::deposit_pnft::deposit_pnft_handler(ctx)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn draw_pnft(
        ctx: Context<DrawPnft>,
        expected_loan_number: u64,
        terms_version: u8,
        max_fee: u64,
        min_deadline: i64,
        principal: u64,
        quote: QuoteArgs,
        window_end: i64,
        ed25519_ix_index: u16,
    ) -> Result<()> {
        instructions::draw_pnft::draw_pnft_handler(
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

    pub fn reclaim_pnft(ctx: Context<ReclaimPnft>, expected_loan_number: u64) -> Result<()> {
        instructions::reclaim_pnft::reclaim_pnft_handler(ctx, expected_loan_number)
    }

    pub fn settle_pnft(
        ctx: Context<SettlePnft>,
        expected_loan_number: u64,
        quote: QuoteArgs,
    ) -> Result<()> {
        instructions::settle_pnft::settle_pnft_handler(ctx, expected_loan_number, quote)
    }

    pub fn forfeit_pnft(ctx: Context<ForfeitPnft>, expected_loan_number: u64) -> Result<()> {
        instructions::forfeit_pnft::forfeit_pnft_handler(ctx, expected_loan_number)
    }

    pub fn deposit_legacy(ctx: Context<DepositLegacy>) -> Result<()> {
        instructions::deposit_legacy::deposit_legacy_handler(ctx)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn draw_legacy(
        ctx: Context<DrawLegacy>,
        expected_loan_number: u64,
        terms_version: u8,
        max_fee: u64,
        min_deadline: i64,
        principal: u64,
        quote: QuoteArgs,
        window_end: i64,
        ed25519_ix_index: u16,
    ) -> Result<()> {
        instructions::draw_legacy::draw_legacy_handler(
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

    pub fn reclaim_legacy(ctx: Context<ReclaimLegacy>, expected_loan_number: u64) -> Result<()> {
        instructions::reclaim_legacy::reclaim_legacy_handler(ctx, expected_loan_number)
    }

    pub fn settle_legacy(
        ctx: Context<SettleLegacy>,
        expected_loan_number: u64,
        quote: QuoteArgs,
    ) -> Result<()> {
        instructions::settle_legacy::settle_legacy_handler(ctx, expected_loan_number, quote)
    }

    pub fn forfeit_legacy(ctx: Context<ForfeitLegacy>, expected_loan_number: u64) -> Result<()> {
        instructions::forfeit_legacy::forfeit_legacy_handler(ctx, expected_loan_number)
    }

    pub fn deposit_compressed<'info>(
        ctx: Context<'_, '_, 'info, 'info, DepositCompressed<'info>>,
        leaf: CompressedLeaf,
    ) -> Result<()> {
        instructions::deposit_compressed::deposit_compressed_handler(ctx, leaf)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn draw_compressed<'info>(
        ctx: Context<'_, '_, 'info, 'info, DrawCompressed<'info>>,
        expected_loan_number: u64,
        terms_version: u8,
        max_fee: u64,
        min_deadline: i64,
        principal: u64,
        quote: SaleQuote,
        window_end: i64,
        leaf: CompressedLeaf,
        ed25519_ix_index: u16,
    ) -> Result<()> {
        instructions::draw_compressed::draw_compressed_handler(
            ctx,
            expected_loan_number,
            terms_version,
            max_fee,
            min_deadline,
            principal,
            quote,
            window_end,
            leaf,
            ed25519_ix_index,
        )
    }

    pub fn reclaim_compressed<'info>(
        ctx: Context<'_, '_, 'info, 'info, ReclaimCompressed<'info>>,
        expected_loan_number: u64,
        leaf: CompressedLeaf,
    ) -> Result<()> {
        instructions::reclaim_compressed::reclaim_compressed_handler(
            ctx,
            expected_loan_number,
            leaf,
        )
    }

    pub fn settle_compressed<'info>(
        ctx: Context<'_, '_, 'info, 'info, SettleCompressed<'info>>,
        expected_loan_number: u64,
        quote: SaleQuote,
        leaf: CompressedLeaf,
    ) -> Result<()> {
        instructions::settle_compressed::settle_compressed_handler(
            ctx,
            expected_loan_number,
            quote,
            leaf,
        )
    }

    pub fn forfeit_compressed<'info>(
        ctx: Context<'_, '_, 'info, 'info, ForfeitCompressed<'info>>,
        expected_loan_number: u64,
        leaf: CompressedLeaf,
    ) -> Result<()> {
        instructions::forfeit_compressed::forfeit_compressed_handler(
            ctx,
            expected_loan_number,
            leaf,
        )
    }

    pub fn forfeit_lost_compressed<'info>(
        ctx: Context<'_, '_, 'info, 'info, ForfeitLostCompressed<'info>>,
        expected_loan_number: u64,
        root: [u8; 32],
        nonce: u64,
        leaf_now: LeafNow,
    ) -> Result<()> {
        instructions::forfeit_lost_compressed::forfeit_lost_compressed_handler(
            ctx,
            expected_loan_number,
            root,
            nonce,
            leaf_now,
        )
    }

    pub fn init_split_config(ctx: Context<InitSplitConfig>, settings: SplitSettings) -> Result<()> {
        instructions::pack_split::init_split_config_handler(ctx, settings)
    }

    pub fn set_split_config(
        ctx: Context<SetSplitConfig>,
        settings: SplitSettings,
        paused: bool,
    ) -> Result<()> {
        instructions::pack_split::set_split_config_handler(ctx, settings, paused)
    }

    pub fn open_split(
        ctx: Context<OpenSplit>,
        split_id: u64,
        terms: SplitTerms,
        prices: Vec<u64>,
        answer: u8,
    ) -> Result<()> {
        instructions::pack_split::open_split_handler(ctx, split_id, terms, prices, answer)
    }

    pub fn join_split(ctx: Context<JoinSplit>, answer: u8, price: u64) -> Result<()> {
        instructions::pack_split::join_split_handler(ctx, answer, price)
    }

    pub fn cancel_split(ctx: Context<CancelSplit>) -> Result<()> {
        instructions::pack_split::cancel_split_handler(ctx)
    }

    pub fn refund_stake(ctx: Context<RefundStake>, answer: u8) -> Result<()> {
        instructions::pack_split::refund_stake_handler(ctx, answer)
    }

    pub fn pay_pack(ctx: Context<PayPack>, expiry: i64) -> Result<()> {
        instructions::pay_pack::pay_pack_handler(ctx, expiry)
    }

    pub fn confirm_delivery(
        ctx: Context<ConfirmDelivery>,
        answer: u8,
        quote: Option<QuoteArgs>,
        ed25519_ix_index: u16,
        delivery_signature: [u8; 64],
    ) -> Result<()> {
        instructions::split_delivery::confirm_delivery_handler(
            ctx,
            answer,
            quote,
            ed25519_ix_index,
            delivery_signature,
        )
    }

    pub fn confirm_delivery_pnft(
        ctx: Context<ConfirmDeliveryPnft>,
        answer: u8,
        quote: Option<QuoteArgs>,
        ed25519_ix_index: u16,
        delivery_signature: [u8; 64],
    ) -> Result<()> {
        instructions::split_delivery_pnft::confirm_delivery_pnft_handler(
            ctx,
            answer,
            quote,
            ed25519_ix_index,
            delivery_signature,
        )
    }

    pub fn confirm_delivery_legacy(
        ctx: Context<ConfirmDeliveryLegacy>,
        answer: u8,
        quote: Option<QuoteArgs>,
        ed25519_ix_index: u16,
        delivery_signature: [u8; 64],
    ) -> Result<()> {
        instructions::split_delivery_legacy::confirm_delivery_legacy_handler(
            ctx,
            answer,
            quote,
            ed25519_ix_index,
            delivery_signature,
        )
    }

    pub fn confirm_delivery_compressed<'info>(
        ctx: Context<'_, '_, 'info, 'info, ConfirmDeliveryCompressed<'info>>,
        answer: u8,
        quote: Option<QuoteArgs>,
        ed25519_ix_index: u16,
        delivery_signature: [u8; 64],
        leaf: CompressedLeaf,
    ) -> Result<()> {
        instructions::split_delivery_compressed::confirm_delivery_compressed_handler(
            ctx,
            answer,
            quote,
            ed25519_ix_index,
            delivery_signature,
            leaf,
        )
    }

    pub fn reimburse_stake(ctx: Context<ReimburseStake>, answer: u8) -> Result<()> {
        instructions::split_delivery::reimburse_stake_handler(ctx, answer)
    }

    pub fn release_late_card(ctx: Context<ReleaseLateCard>) -> Result<()> {
        instructions::split_delivery::release_late_card_handler(ctx)
    }

    pub fn release_late_pnft(ctx: Context<ReleaseLatePnft>) -> Result<()> {
        instructions::split_delivery_pnft::release_late_pnft_handler(ctx)
    }

    pub fn release_late_legacy(ctx: Context<ReleaseLateLegacy>) -> Result<()> {
        instructions::split_delivery_legacy::release_late_legacy_handler(ctx)
    }

    pub fn release_late_compressed<'info>(
        ctx: Context<'_, '_, 'info, 'info, ReleaseLateCompressed<'info>>,
        leaf: CompressedLeaf,
    ) -> Result<()> {
        instructions::split_delivery_compressed::release_late_compressed_handler(ctx, leaf)
    }

    pub fn close_split(ctx: Context<CloseSplit>) -> Result<()> {
        instructions::split_delivery::close_split_handler(ctx)
    }
}
