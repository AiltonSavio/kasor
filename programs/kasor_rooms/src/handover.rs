//! A slot's Card leaves it, one set of instructions per Card standard (ADR 0026). The ledger asks `room.rs` whether the
//! step may happen and moves the room's money the same way for every standard. Each standard reads its own Card and
//! moves it with the lending program's code for that standard.
use anchor_lang::{prelude::*, solana_program::sysvar::instructions as instructions_sysvar};
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{Mint, Token, TokenAccount},
};
use kasor::{
    compressed_asset::{
        asset_id, CompressedLeaf, TransferV2, ACCOUNT_COMPRESSION, BUBBLEGUM, COLLECTOR_CRYPT_TREE,
        NOOP,
    },
    core_asset::{read_card, Transfer, CORE_PROGRAM},
    errors::KasorError,
    legacy_asset::{
        require_legacy_destination, require_legacy_held_by, require_legacy_metadata_address,
        verify_legacy, LegacyTransfer,
    },
    pnft_asset::{
        close_custody_token, read_named_rule_set, require_allowed_rule_set, require_clean_record,
        require_collector_crypt_collection, require_exit_rule_set, require_held_by,
        require_rule_set_passed, require_usable_destination, verify_pnft, TransferV1, AUTH_RULES,
        TOKEN_METADATA,
    },
};

use crate::{
    funded::{pay_from_vault, transfer, CardHandedOver, CardHeld},
    pool::{MysteryPool, POOL_SEED, POOL_USDC_SEED},
    room::{
        Card, Room, ROOM_SEED, ROOM_VAULT_SEED, SLOT_SEED, STANDARD_COMPRESSED, STANDARD_CORE,
        STANDARD_LEGACY, STANDARD_PNFT,
    },
    terms::KIND_FUNDED,
    Allocation, RoomError, ALLOCATION_SEED,
};

fn unreadable(_: Error) -> Error {
    error!(RoomError::CardNotReadable)
}

fn not_in_slot(_: Error) -> Error {
    error!(RoomError::CardNotInSlot)
}

fn refused(_: Error) -> Error {
    error!(RoomError::CardTransferRefused)
}

/// The slot and the room's money, the same for every Card standard.
#[derive(Accounts)]
#[instruction(index: u8)]
pub struct SlotLedger<'info> {
    /// Whoever sends the step; it pays what the Card's own program charges.
    #[account(mut)]
    pub caller: Signer<'info>,
    #[account(mut, seeds = [ROOM_SEED, room.room.as_ref()], bump = room.bump)]
    pub room: Box<Account<'info, Room>>,
    /// A Mystery Pack Room's result. A Battle has none, and a release needs none.
    #[account(seeds = [ALLOCATION_SEED, &[KIND_FUNDED], room.room.as_ref()], bump = allocation.bump)]
    pub allocation: Option<Box<Account<'info, Allocation>>>,
    /// CHECK: the slot's address; it holds no data and signs for its Card.
    #[account(seeds = [SLOT_SEED, room.key().as_ref(), &[index]], bump)]
    pub slot: UncheckedAccount<'info>,
    #[account(mut, seeds = [ROOM_VAULT_SEED, room.key().as_ref()], bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, seeds = [POOL_SEED], bump = pool.bump)]
    pub pool: Box<Account<'info, MysteryPool>>,
    #[account(mut, seeds = [POOL_USDC_SEED], bump)]
    pub pool_usdc: Box<Account<'info, TokenAccount>>,
    /// The caller's USDC, which only a swap back spends.
    #[account(mut, token::mint = usdc_mint, token::authority = caller)]
    pub caller_usdc: Option<Box<Account<'info, TokenAccount>>>,
    #[account(address = room.parties.usdc_mint @ RoomError::WrongMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
}

impl<'info> SlotLedger<'info> {
    fn slot_signs<T>(
        &self,
        index: u8,
        bump: u8,
        sign: impl FnOnce(&[&[u8]]) -> Result<T>,
    ) -> Result<T> {
        let room = self.room.key();
        sign(&[SLOT_SEED, room.as_ref(), &[index], &[bump]])
    }

    /// The slot's part of the reserve goes back to the pool.
    fn return_reserve(&mut self, price: u64) -> Result<()> {
        self.pool.release(price)?;
        pay_from_vault(
            &self.room,
            &self.vault,
            &self.usdc_mint,
            self.pool_usdc.to_account_info(),
            &self.token_program,
            price,
        )
    }

    /// Said once the Card has moved.
    fn handed_over(&self, index: u8, card: Card, to: Pubkey) -> Result<()> {
        emit!(CardHandedOver {
            room: self.room.room,
            index,
            card: card.key,
            to
        });
        Ok(())
    }

    /// Each step below returns the wallet the Card must now be sent to.
    fn deliver(&mut self, index: u8, card: Card) -> Result<Pubkey> {
        let now = Clock::get()?.unix_timestamp;
        let allocation = self.allocation.as_deref().map(|it| &**it);
        let (assignee, price) =
            self.room
                .deliver(index, card, self.caller.key(), allocation, now)?;
        self.return_reserve(price)?;
        Ok(assignee)
    }

    fn hold(&mut self, index: u8, card: Card) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let allocation = self.allocation.as_deref().map(|it| &**it);
        let price = self
            .room
            .hold(index, card, self.caller.key(), allocation, now)?;
        self.return_reserve(price)?;
        emit!(CardHeld {
            room: self.room.room,
            index,
            card: card.key
        });
        Ok(())
    }

    fn send_held(&mut self, index: u8, card: Card, recipient: Pubkey) -> Result<Pubkey> {
        let now = Clock::get()?.unix_timestamp;
        let allocation = self.allocation.as_deref().map(|it| &**it);
        self.room
            .send_held(index, card, self.caller.key(), recipient, allocation, now)?;
        Ok(recipient)
    }

    fn swap_back(&mut self, index: u8, card: Card) -> Result<Pubkey> {
        let now = Clock::get()?.unix_timestamp;
        let assignee = self.caller.key();
        let allocation = self.allocation.as_deref().map(|it| &**it);
        let price = self
            .room
            .swap_back(index, card, assignee, allocation, now)?;
        let caller_usdc = self
            .caller_usdc
            .as_ref()
            .ok_or_else(|| error!(RoomError::NotTheSeatsUsdcAccount))?;
        transfer(
            &self.token_program,
            &self.usdc_mint,
            caller_usdc.to_account_info(),
            self.pool_usdc.to_account_info(),
            self.caller.to_account_info(),
            &[],
            price,
        )?;
        Ok(assignee)
    }

    fn release(&mut self, index: u8, card: Card) -> Result<Pubkey> {
        self.room.release_card(index, card, self.caller.key())
    }
}

#[derive(Accounts)]
pub struct HandOverCore<'info> {
    pub ledger: SlotLedger<'info>,
    /// CHECK: read strictly as a Core asset the slot owns, in the room's collection.
    #[account(mut)]
    pub card: UncheckedAccount<'info>,
    /// CHECK: the Card's collection, compared with the one the Card names; the room's own unless the Card only leaves
    /// for the Treasury.
    pub collection: UncheckedAccount<'info>,
    /// CHECK: compared with the wallet the rule names: the assignee, or Kasor's Treasury.
    pub recipient: UncheckedAccount<'info>,
    /// CHECK: the Core program, by address.
    #[account(address = CORE_PROGRAM)]
    pub core_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

impl HandOverCore<'_> {
    /// A Core asset the slot's address owns, in the collection the room copied from the pool, with nothing on it a
    /// pulled Card does not carry: what a slot hands to an assignee.
    fn card(&self) -> Result<Card> {
        require_keys_eq!(
            self.collection.key(),
            self.ledger.room.parties.collection,
            RoomError::CardNotTheVaults
        );
        self.leaving()
    }

    /// A Core asset the slot's address owns, passed with the collection it names now: what goes to the Treasury.
    fn leaving(&self) -> Result<Card> {
        let card = read_card(&self.card).map_err(unreadable)?;
        require_keys_eq!(card.owner, self.ledger.slot.key(), RoomError::CardNotInSlot);
        require_keys_eq!(
            card.collection,
            self.collection.key(),
            RoomError::CardNotTheVaults
        );
        Ok(Card {
            key: self.card.key(),
            standard: STANDARD_CORE,
        })
    }

    fn send(&self, index: u8, bump: u8, to: Pubkey) -> Result<()> {
        require_keys_eq!(self.recipient.key(), to, RoomError::WrongRecipient);
        self.ledger.slot_signs(index, bump, |seeds| {
            Transfer {
                core_program: &self.core_program,
                asset: &self.card,
                collection: &self.collection,
                payer: &self.ledger.caller,
                authority: &self.ledger.slot,
                new_owner: &self.recipient,
                system_program: &self.system_program,
            }
            .invoke(&[seeds])
            .map_err(refused)
        })
    }
}

pub(crate) fn deliver_core(ctx: Context<HandOverCore>, index: u8) -> Result<()> {
    let card = ctx.accounts.card()?;
    let to = ctx.accounts.ledger.deliver(index, card)?;
    ctx.accounts.send(index, ctx.bumps.ledger.slot, to)?;
    ctx.accounts.ledger.handed_over(index, card, to)
}

pub(crate) fn swap_back_core(ctx: Context<HandOverCore>, index: u8) -> Result<()> {
    let card = ctx.accounts.card()?;
    let to = ctx.accounts.ledger.swap_back(index, card)?;
    ctx.accounts.send(index, ctx.bumps.ledger.slot, to)?;
    ctx.accounts.ledger.handed_over(index, card, to)
}

pub(crate) fn release_core(ctx: Context<HandOverCore>, index: u8) -> Result<()> {
    let card = ctx.accounts.leaving()?;
    let to = ctx.accounts.ledger.release(index, card)?;
    ctx.accounts.send(index, ctx.bumps.ledger.slot, to)?;
    ctx.accounts.ledger.handed_over(index, card, to)
}

/// A pNFT at a slot: its mint, the mint's Metadata and MasterEdition, and the slot's token account and TokenRecord.
#[derive(Accounts)]
pub struct SlotPnft<'info> {
    /// CHECK: the pNFT's mint, read by the handler.
    pub card: UncheckedAccount<'info>,
    /// CHECK: the mint's Metadata, read by the handler.
    #[account(mut)]
    pub metadata: UncheckedAccount<'info>,
    /// CHECK: the mint's MasterEdition, read by the handler.
    pub edition: UncheckedAccount<'info>,
    /// CHECK: the slot's token account of the mint, read by the handler; closed when the Card leaves.
    #[account(mut)]
    pub slot_token: UncheckedAccount<'info>,
    /// CHECK: the slot's TokenRecord, read by the handler; Token Metadata closes it.
    #[account(mut)]
    pub slot_record: UncheckedAccount<'info>,
    /// CHECK: the rule set the Metadata names, or absent when it names none.
    pub rule_set: Option<UncheckedAccount<'info>>,
}

impl SlotPnft<'_> {
    fn held_by(&self, slot: &Pubkey) -> Result<Card> {
        require_held_by(
            &self.slot_token,
            &self.card.key(),
            slot,
            KasorError::CardNotHeldBySplit,
        )
        .map_err(not_in_slot)?;
        Ok(Card {
            key: self.card.key(),
            standard: STANDARD_PNFT,
        })
    }

    /// A pNFT of the Vault's collection under the Foundation rule set (or none) that the slot holds, unencumbered:
    /// what a slot fixes to an assignee.
    fn card(&self, slot: &Pubkey) -> Result<Card> {
        let facts = verify_pnft(&self.card, &self.metadata, &self.edition).map_err(unreadable)?;
        require_collector_crypt_collection(&facts)
            .map_err(|_| error!(RoomError::CardNotTheVaults))?;
        require_allowed_rule_set(&facts).map_err(unreadable)?;
        require_rule_set_passed(&facts, self.rule_set.as_deref()).map_err(unreadable)?;
        let card = self.held_by(slot)?;
        require_clean_record(&self.slot_record, &card.key, &self.slot_token.key())
            .map_err(not_in_slot)?;
        Ok(card)
    }

    /// A pNFT the slot holds, passed with the rule set its Metadata names now: what leaves a slot whose Card is
    /// already fixed, or goes to the Treasury. A rule set that changed while the Card waited does not keep it in.
    fn leaving(&self, slot: &Pubkey) -> Result<Card> {
        let named = read_named_rule_set(&self.card, &self.metadata).map_err(unreadable)?;
        require_exit_rule_set(named, self.rule_set.as_deref()).map_err(unreadable)?;
        self.held_by(slot)
    }
}

#[derive(Accounts)]
pub struct HoldPnft<'info> {
    pub ledger: SlotLedger<'info>,
    pub pnft: SlotPnft<'info>,
}

#[derive(Accounts)]
pub struct HandOverPnft<'info> {
    pub ledger: SlotLedger<'info>,
    pub pnft: SlotPnft<'info>,
    /// CHECK: compared with the wallet the rule names.
    pub recipient: UncheckedAccount<'info>,
    /// CHECK: the recipient's token account of the mint, read by the handler.
    #[account(mut)]
    pub recipient_token: UncheckedAccount<'info>,
    /// CHECK: the recipient's TokenRecord, read by the handler.
    #[account(mut)]
    pub recipient_record: UncheckedAccount<'info>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
    /// CHECK: the instructions sysvar, by address.
    #[account(address = instructions_sysvar::ID @ RoomError::WrongProgram)]
    pub sysvar_instructions: UncheckedAccount<'info>,
    /// CHECK: Token Metadata, by address.
    #[account(address = TOKEN_METADATA @ RoomError::WrongProgram)]
    pub token_metadata_program: UncheckedAccount<'info>,
    /// CHECK: Auth Rules, by address.
    #[account(address = AUTH_RULES @ RoomError::WrongProgram)]
    pub auth_rules_program: UncheckedAccount<'info>,
}

impl HandOverPnft<'_> {
    /// The caller pays for the recipient's token account and TokenRecord and receives the rent of the slot's.
    fn send(&self, index: u8, bump: u8, to: Pubkey) -> Result<()> {
        require_keys_eq!(self.recipient.key(), to, RoomError::WrongRecipient);
        require_usable_destination(
            &self.recipient_token,
            &self.recipient_record,
            &self.pnft.card.key(),
            &to,
            KasorError::WrongDestinationToken,
        )
        .map_err(|_| error!(RoomError::RecipientAccountUnusable))?;
        let token_program = self.ledger.token_program.to_account_info();
        self.ledger.slot_signs(index, bump, |seeds| {
            TransferV1 {
                token: &self.pnft.slot_token,
                token_owner: &self.ledger.slot,
                destination_token: &self.recipient_token,
                destination_owner: &self.recipient,
                mint: &self.pnft.card,
                metadata: &self.pnft.metadata,
                edition: &self.pnft.edition,
                owner_record: &self.pnft.slot_record,
                destination_record: &self.recipient_record,
                authority: &self.ledger.slot,
                payer: &self.ledger.caller,
                system_program: &self.system_program,
                sysvar_instructions: &self.sysvar_instructions,
                token_program: &token_program,
                associated_token_program: &self.associated_token_program,
                auth_rules_program: &self.auth_rules_program,
                token_metadata_program: &self.token_metadata_program,
                rule_set: self.pnft.rule_set.as_deref(),
            }
            .invoke(&[seeds])
            .map_err(refused)?;
            close_custody_token(
                &token_program,
                &self.pnft.slot_token,
                &self.ledger.caller,
                &self.ledger.slot,
                seeds,
            )
        })
    }
}

pub(crate) fn deliver_pnft(ctx: Context<HandOverPnft>, index: u8) -> Result<()> {
    let a = ctx.accounts;
    let card = a.pnft.card(a.ledger.slot.key)?;
    let to = a.ledger.deliver(index, card)?;
    a.send(index, ctx.bumps.ledger.slot, to)?;
    a.ledger.handed_over(index, card, to)
}

pub(crate) fn hold_pnft(ctx: Context<HoldPnft>, index: u8) -> Result<()> {
    let a = ctx.accounts;
    let card = a.pnft.card(a.ledger.slot.key)?;
    a.ledger.hold(index, card)
}

pub(crate) fn send_pnft(ctx: Context<HandOverPnft>, index: u8) -> Result<()> {
    let a = ctx.accounts;
    let card = a.pnft.leaving(a.ledger.slot.key)?;
    let to = a.ledger.send_held(index, card, a.recipient.key())?;
    a.send(index, ctx.bumps.ledger.slot, to)?;
    a.ledger.handed_over(index, card, to)
}

pub(crate) fn swap_back_pnft(ctx: Context<HandOverPnft>, index: u8) -> Result<()> {
    let a = ctx.accounts;
    let card = a.pnft.card(a.ledger.slot.key)?;
    let to = a.ledger.swap_back(index, card)?;
    a.send(index, ctx.bumps.ledger.slot, to)?;
    a.ledger.handed_over(index, card, to)
}

pub(crate) fn release_pnft(ctx: Context<HandOverPnft>, index: u8) -> Result<()> {
    let a = ctx.accounts;
    let card = a.pnft.leaving(a.ledger.slot.key)?;
    let to = a.ledger.release(index, card)?;
    a.send(index, ctx.bumps.ledger.slot, to)?;
    a.ledger.handed_over(index, card, to)
}

/// A Legacy NFT at a slot: its mint, the mint's Metadata and MasterEdition, and the slot's token account.
#[derive(Accounts)]
pub struct SlotLegacy<'info> {
    /// CHECK: the Card's mint, read by the handler.
    pub card: UncheckedAccount<'info>,
    /// CHECK: the mint's Metadata, read by the handler.
    #[account(mut)]
    pub metadata: UncheckedAccount<'info>,
    /// CHECK: the mint's MasterEdition, read by the handler.
    pub edition: UncheckedAccount<'info>,
    /// CHECK: the slot's token account of the mint, read by the handler; closed when the Card leaves.
    #[account(mut)]
    pub slot_token: UncheckedAccount<'info>,
}

impl SlotLegacy<'_> {
    fn held_by(&self, slot: &Pubkey) -> Result<Card> {
        require_legacy_held_by(
            &self.slot_token,
            &self.card.key(),
            slot,
            KasorError::CardNotHeldBySplit,
        )
        .map_err(not_in_slot)?;
        Ok(Card {
            key: self.card.key(),
            standard: STANDARD_LEGACY,
        })
    }

    /// A Legacy NFT of the Vault's collection that the slot holds, not frozen and unencumbered.
    fn card(&self, slot: &Pubkey) -> Result<Card> {
        verify_legacy(&self.card, &self.metadata, &self.edition).map_err(unreadable)?;
        self.held_by(slot)
    }

    /// A Legacy NFT the slot holds, checked as a Loan's exit checks it: its Metadata's address and the holding.
    fn leaving(&self, slot: &Pubkey) -> Result<Card> {
        require_legacy_metadata_address(&self.card, &self.metadata).map_err(unreadable)?;
        self.held_by(slot)
    }
}

#[derive(Accounts)]
pub struct HoldLegacy<'info> {
    pub ledger: SlotLedger<'info>,
    pub legacy: SlotLegacy<'info>,
}

#[derive(Accounts)]
pub struct HandOverLegacy<'info> {
    pub ledger: SlotLedger<'info>,
    pub legacy: SlotLegacy<'info>,
    /// CHECK: compared with the wallet the rule names.
    pub recipient: UncheckedAccount<'info>,
    /// CHECK: the recipient's token account of the mint, read by the handler.
    #[account(mut)]
    pub recipient_token: UncheckedAccount<'info>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
    /// CHECK: the instructions sysvar, by address.
    #[account(address = instructions_sysvar::ID @ RoomError::WrongProgram)]
    pub sysvar_instructions: UncheckedAccount<'info>,
    /// CHECK: Token Metadata, by address.
    #[account(address = TOKEN_METADATA @ RoomError::WrongProgram)]
    pub token_metadata_program: UncheckedAccount<'info>,
}

impl HandOverLegacy<'_> {
    /// The caller pays for the recipient's token account when it is new and receives the rent of the slot's.
    fn send(&self, index: u8, bump: u8, to: Pubkey) -> Result<()> {
        require_keys_eq!(self.recipient.key(), to, RoomError::WrongRecipient);
        require_legacy_destination(
            &self.recipient_token,
            &self.legacy.card.key(),
            &to,
            KasorError::WrongDestinationToken,
        )
        .map_err(|_| error!(RoomError::RecipientAccountUnusable))?;
        let token_program = self.ledger.token_program.to_account_info();
        self.ledger.slot_signs(index, bump, |seeds| {
            LegacyTransfer {
                token: &self.legacy.slot_token,
                token_owner: &self.ledger.slot,
                destination_token: &self.recipient_token,
                destination_owner: &self.recipient,
                mint: &self.legacy.card,
                metadata: &self.legacy.metadata,
                authority: &self.ledger.slot,
                payer: &self.ledger.caller,
                system_program: &self.system_program,
                sysvar_instructions: &self.sysvar_instructions,
                token_program: &token_program,
                associated_token_program: &self.associated_token_program,
                token_metadata_program: &self.token_metadata_program,
            }
            .invoke(&[seeds])
            .map_err(refused)?;
            close_custody_token(
                &token_program,
                &self.legacy.slot_token,
                &self.ledger.caller,
                &self.ledger.slot,
                seeds,
            )
        })
    }
}

pub(crate) fn deliver_legacy(ctx: Context<HandOverLegacy>, index: u8) -> Result<()> {
    let a = ctx.accounts;
    let card = a.legacy.card(a.ledger.slot.key)?;
    let to = a.ledger.deliver(index, card)?;
    a.send(index, ctx.bumps.ledger.slot, to)?;
    a.ledger.handed_over(index, card, to)
}

pub(crate) fn hold_legacy(ctx: Context<HoldLegacy>, index: u8) -> Result<()> {
    let a = ctx.accounts;
    let card = a.legacy.card(a.ledger.slot.key)?;
    a.ledger.hold(index, card)
}

pub(crate) fn send_legacy(ctx: Context<HandOverLegacy>, index: u8) -> Result<()> {
    let a = ctx.accounts;
    let card = a.legacy.leaving(a.ledger.slot.key)?;
    let to = a.ledger.send_held(index, card, a.recipient.key())?;
    a.send(index, ctx.bumps.ledger.slot, to)?;
    a.ledger.handed_over(index, card, to)
}

pub(crate) fn swap_back_legacy(ctx: Context<HandOverLegacy>, index: u8) -> Result<()> {
    let a = ctx.accounts;
    let card = a.legacy.card(a.ledger.slot.key)?;
    let to = a.ledger.swap_back(index, card)?;
    a.send(index, ctx.bumps.ledger.slot, to)?;
    a.ledger.handed_over(index, card, to)
}

pub(crate) fn release_legacy(ctx: Context<HandOverLegacy>, index: u8) -> Result<()> {
    let a = ctx.accounts;
    let card = a.legacy.leaving(a.ledger.slot.key)?;
    let to = a.ledger.release(index, card)?;
    a.send(index, ctx.bumps.ledger.slot, to)?;
    a.ledger.handed_over(index, card, to)
}

/// A compressed Card has no account: it is leaf `leaf.nonce` of a tree, and its address is derived. Bubblegum rebuilds
/// the leaf with the slot as owner, the delegate and the collection passed, and moves it only if the tree holds exactly
/// that leaf. The remaining accounts are the leaf's proof nodes, from the leaf up.
#[derive(Accounts)]
pub struct HandOverCompressed<'info> {
    pub ledger: SlotLedger<'info>,
    /// CHECK: compared with the wallet the rule names.
    pub recipient: UncheckedAccount<'info>,
    /// CHECK: the leaf's delegate (the slot itself when it has none); Bubblegum checks it against the leaf.
    pub leaf_delegate: UncheckedAccount<'info>,
    /// CHECK: the tree's TreeConfig; Bubblegum checks it is the tree's.
    #[account(mut)]
    pub tree_config: UncheckedAccount<'info>,
    /// CHECK: an account compression tree; Bubblegum checks the leaf against it.
    #[account(mut, owner = ACCOUNT_COMPRESSION @ RoomError::CardNotReadable)]
    pub merkle_tree: UncheckedAccount<'info>,
    /// CHECK: the leaf's collection; Bubblegum checks the leaf is in it.
    pub collection: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
    /// CHECK: Bubblegum, by address.
    #[account(address = BUBBLEGUM @ RoomError::WrongProgram)]
    pub bubblegum_program: UncheckedAccount<'info>,
    /// CHECK: account compression, by address.
    #[account(address = ACCOUNT_COMPRESSION @ RoomError::WrongProgram)]
    pub compression_program: UncheckedAccount<'info>,
    /// CHECK: the noop program Bubblegum logs through, by address.
    #[account(address = NOOP @ RoomError::WrongProgram)]
    pub log_wrapper: UncheckedAccount<'info>,
}

impl<'info> HandOverCompressed<'info> {
    fn leaf(&self, leaf: &CompressedLeaf) -> Card {
        Card {
            key: asset_id(self.merkle_tree.key, leaf.nonce),
            standard: STANDARD_COMPRESSED,
        }
    }

    /// A leaf of the Vault's tree, in the room's collection, that the slot owns with no delegate: what a slot hands
    /// to an assignee.
    fn card(&self, leaf: &CompressedLeaf) -> Result<Card> {
        require_keys_eq!(
            self.merkle_tree.key(),
            COLLECTOR_CRYPT_TREE,
            RoomError::CardNotTheVaults
        );
        require_keys_eq!(
            self.collection.key(),
            self.ledger.room.parties.collection,
            RoomError::CardNotTheVaults
        );
        require_keys_eq!(
            self.leaf_delegate.key(),
            self.ledger.slot.key(),
            RoomError::CardNotInSlot
        );
        Ok(self.leaf(leaf))
    }

    fn send(
        &self,
        index: u8,
        bump: u8,
        to: Pubkey,
        leaf: &CompressedLeaf,
        proof: &[AccountInfo<'info>],
    ) -> Result<()> {
        require_keys_eq!(self.recipient.key(), to, RoomError::WrongRecipient);
        self.ledger.slot_signs(index, bump, |seeds| {
            TransferV2 {
                tree_config: &self.tree_config,
                payer: &self.ledger.caller,
                owner: &self.ledger.slot,
                leaf_delegate: &self.leaf_delegate,
                new_owner: &self.recipient,
                merkle_tree: &self.merkle_tree,
                collection: &self.collection,
                log_wrapper: &self.log_wrapper,
                compression_program: &self.compression_program,
                system_program: &self.system_program,
                bubblegum_program: &self.bubblegum_program,
                proof,
            }
            .invoke(leaf, &[seeds])
            .map_err(refused)
        })
    }
}

pub(crate) fn deliver_compressed<'info>(
    ctx: Context<'_, '_, 'info, 'info, HandOverCompressed<'info>>,
    index: u8,
    leaf: CompressedLeaf,
) -> Result<()> {
    let a = ctx.accounts;
    let card = a.card(&leaf)?;
    let to = a.ledger.deliver(index, card)?;
    a.send(
        index,
        ctx.bumps.ledger.slot,
        to,
        &leaf,
        ctx.remaining_accounts,
    )?;
    a.ledger.handed_over(index, card, to)
}

pub(crate) fn swap_back_compressed<'info>(
    ctx: Context<'_, '_, 'info, 'info, HandOverCompressed<'info>>,
    index: u8,
    leaf: CompressedLeaf,
) -> Result<()> {
    let a = ctx.accounts;
    let card = a.card(&leaf)?;
    let to = a.ledger.swap_back(index, card)?;
    a.send(
        index,
        ctx.bumps.ledger.slot,
        to,
        &leaf,
        ctx.remaining_accounts,
    )?;
    a.ledger.handed_over(index, card, to)
}

/// Only the destination is fixed, so any tree, collection and delegate the leaf really has will do: Bubblegum moves it
/// only if the slot owns it.
pub(crate) fn release_compressed<'info>(
    ctx: Context<'_, '_, 'info, 'info, HandOverCompressed<'info>>,
    index: u8,
    leaf: CompressedLeaf,
) -> Result<()> {
    let a = ctx.accounts;
    let card = a.leaf(&leaf);
    let to = a.ledger.release(index, card)?;
    a.send(
        index,
        ctx.bumps.ledger.slot,
        to,
        &leaf,
        ctx.remaining_accounts,
    )?;
    a.ledger.handed_over(index, card, to)
}
