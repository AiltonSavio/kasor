//! The instructions of a funded Mystery Pack Room (ADR 0026). Each one asks `room.rs` whether it may happen and what
//! it moves, then moves exactly that.
use anchor_lang::{
    prelude::*,
    solana_program::{
        instruction::{get_stack_height, TRANSACTION_LEVEL_STACK_HEIGHT},
        program::invoke_signed,
        system_program,
        sysvar::instructions::{load_current_index_checked, load_instruction_at_checked},
    },
    Discriminator,
};
use anchor_spl::{
    associated_token::{self, get_associated_token_address, AssociatedToken, Create},
    token::{self, Mint, Token, TokenAccount, TransferChecked},
};
use kasor::{
    core_asset::{read_card, Transfer, CORE_PROGRAM},
    quote::{ed25519_signed, ED25519_PROGRAM},
};

use crate::{
    pack_message::{parse_pack_message, COMPUTE_BUDGET_PROGRAM, MEMO_PROGRAM},
    pool::{pay_from_pool, MysteryPool, POOL_SEED, POOL_USDC_SEED},
    room::{Room, Unwound, ROOM_SEED, ROOM_VAULT_SEED, SLOT_SEED},
    terms::KIND_FUNDED,
    vrf, Allocation, AssignmentRequested, Pack, RoomError, RosterFrozen, Seat, State,
    ALLOCATION_SEED,
};

/// A seat is a wallet that signs its own entry: no program stands between it and the room, and nothing but a key
/// controls it.
fn require_plain_wallet_at_top_level(player: &AccountInfo) -> Result<()> {
    require!(
        get_stack_height() == TRANSACTION_LEVEL_STACK_HEIGHT,
        RoomError::NotTopLevel
    );
    require!(
        player.is_signer
            && *player.owner == system_program::ID
            && !player.executable
            && player.data_is_empty(),
        RoomError::SeatNotPlainWallet
    );
    Ok(())
}

fn transfer<'info>(
    token_program: &Program<'info, Token>,
    mint: &Account<'info, Mint>,
    from: AccountInfo<'info>,
    to: AccountInfo<'info>,
    authority: AccountInfo<'info>,
    seeds: &[&[u8]],
    amount: u64,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    let accounts = TransferChecked {
        from,
        mint: mint.to_account_info(),
        to,
        authority,
    };
    let signer = [seeds];
    let ctx = if seeds.is_empty() {
        CpiContext::new(token_program.to_account_info(), accounts)
    } else {
        CpiContext::new_with_signer(token_program.to_account_info(), accounts, &signer)
    };
    token::transfer_checked(ctx, amount, mint.decimals)
}

/// Moves USDC out of the room's vault, signed by the room.
fn pay_from_vault<'info>(
    room: &Account<'info, Room>,
    vault: &Account<'info, TokenAccount>,
    mint: &Account<'info, Mint>,
    to: AccountInfo<'info>,
    token_program: &Program<'info, Token>,
    amount: u64,
) -> Result<()> {
    transfer(
        token_program,
        mint,
        vault.to_account_info(),
        to,
        room.to_account_info(),
        &[ROOM_SEED, room.room.as_ref(), &[room.bump]],
        amount,
    )
}

/// The wallet's USDC account, created at `payer`'s cost when it is gone. An account its owner closed never blocks
/// what the room owes them.
fn usdc_account_of<'info>(
    payer: &Signer<'info>,
    wallet: &AccountInfo<'info>,
    account: &AccountInfo<'info>,
    mint: &Account<'info, Mint>,
    associated_token_program: &Program<'info, AssociatedToken>,
    token_program: &Program<'info, Token>,
    system_program: &Program<'info, System>,
) -> Result<()> {
    require_keys_eq!(
        account.key(),
        get_associated_token_address(wallet.key, &mint.key()),
        RoomError::NotTheSeatsUsdcAccount
    );
    associated_token::create_idempotent(CpiContext::new(
        associated_token_program.to_account_info(),
        Create {
            payer: payer.to_account_info(),
            associated_token: account.clone(),
            authority: wallet.clone(),
            mint: mint.to_account_info(),
            system_program: system_program.to_account_info(),
            token_program: token_program.to_account_info(),
        },
    ))
}

#[derive(Accounts)]
#[instruction(room_id: [u8; 32])]
pub struct OpenRoom<'info> {
    pub player: Signer<'info>,
    /// Kasor's server: it agrees to the Packs and pays the rent.
    #[account(mut, address = pool.settings.parties.server @ RoomError::NotTheServer)]
    pub server: Signer<'info>,
    #[account(seeds = [POOL_SEED], bump = pool.bump)]
    pub pool: Box<Account<'info, MysteryPool>>,
    #[account(init, payer = server, space = 8 + Room::INIT_SPACE, seeds = [ROOM_SEED, room_id.as_ref()], bump)]
    pub room: Box<Account<'info, Room>>,
    #[account(
        init,
        payer = server,
        seeds = [ROOM_VAULT_SEED, room.key().as_ref()],
        bump,
        token::mint = usdc_mint,
        token::authority = room
    )]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = usdc_mint, token::authority = player)]
    pub player_usdc: Box<Account<'info, TokenAccount>>,
    #[account(address = pool.settings.parties.usdc_mint @ RoomError::WrongMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

pub(crate) fn open_room(
    ctx: Context<OpenRoom>,
    room_id: [u8; 32],
    packs: [Pack; 2],
    entry: u64,
    mint: Pubkey,
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let a = &ctx.accounts;
    require!(!a.pool.settings.paused, RoomError::NewRoomsPaused);
    require_plain_wallet_at_top_level(&a.player)?;
    let first = Seat {
        player: a.player.key(),
        mint,
    };
    let room = Room::open(
        ctx.bumps.room,
        room_id,
        first,
        packs,
        entry,
        a.pool.settings.largest_price,
        a.pool.settings.parties,
        now,
    )?;
    transfer(
        &a.token_program,
        &a.usdc_mint,
        a.player_usdc.to_account_info(),
        a.vault.to_account_info(),
        a.player.to_account_info(),
        &[],
        entry,
    )?;
    ctx.accounts.room.set_inner(room);
    emit!(RoomOpened {
        room: room_id,
        player: first.player
    });
    Ok(())
}

#[derive(Accounts)]
pub struct LeaveRoom<'info> {
    pub player: Signer<'info>,
    #[account(mut, seeds = [ROOM_SEED, room.room.as_ref()], bump = room.bump)]
    pub room: Box<Account<'info, Room>>,
    #[account(mut, seeds = [ROOM_VAULT_SEED, room.key().as_ref()], bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = usdc_mint, token::authority = player)]
    pub player_usdc: Box<Account<'info, TokenAccount>>,
    #[account(address = room.parties.usdc_mint @ RoomError::WrongMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
}

pub(crate) fn leave_room(ctx: Context<LeaveRoom>) -> Result<()> {
    let entry = ctx.accounts.room.leave(ctx.accounts.player.key())?;
    let a = &ctx.accounts;
    pay_from_vault(
        &a.room,
        &a.vault,
        &a.usdc_mint,
        a.player_usdc.to_account_info(),
        &a.token_program,
        entry,
    )?;
    emit!(RoomClosed { room: a.room.room });
    Ok(())
}

#[derive(Accounts)]
pub struct ExpireRoom<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [ROOM_SEED, room.room.as_ref()], bump = room.bump)]
    pub room: Box<Account<'info, Room>>,
    #[account(mut, seeds = [ROOM_VAULT_SEED, room.key().as_ref()], bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    /// CHECK: the first seat's wallet, by address.
    #[account(address = room.seats[0].player @ RoomError::NotThisSeat)]
    pub player: UncheckedAccount<'info>,
    /// CHECK: the first seat's USDC account, by address; created here when it is gone.
    #[account(mut)]
    pub player_usdc: UncheckedAccount<'info>,
    #[account(address = room.parties.usdc_mint @ RoomError::WrongMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

pub(crate) fn expire_room(ctx: Context<ExpireRoom>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let entry = ctx.accounts.room.expire(now)?;
    let a = &ctx.accounts;
    usdc_account_of(
        &a.payer,
        &a.player,
        &a.player_usdc,
        &a.usdc_mint,
        &a.associated_token_program,
        &a.token_program,
        &a.system_program,
    )?;
    pay_from_vault(
        &a.room,
        &a.vault,
        &a.usdc_mint,
        a.player_usdc.to_account_info(),
        &a.token_program,
        entry,
    )?;
    emit!(RoomClosed { room: a.room.room });
    Ok(())
}

#[derive(Accounts)]
pub struct JoinRoom<'info> {
    pub player: Signer<'info>,
    #[account(mut, address = room.parties.server @ RoomError::NotTheServer)]
    pub server: Signer<'info>,
    #[account(mut, seeds = [POOL_SEED], bump = pool.bump)]
    pub pool: Box<Account<'info, MysteryPool>>,
    #[account(mut, seeds = [POOL_USDC_SEED], bump)]
    pub pool_usdc: Box<Account<'info, TokenAccount>>,
    #[account(mut, seeds = [ROOM_SEED, room.room.as_ref()], bump = room.bump)]
    pub room: Box<Account<'info, Room>>,
    #[account(mut, seeds = [ROOM_VAULT_SEED, room.key().as_ref()], bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = usdc_mint, token::authority = player)]
    pub player_usdc: Box<Account<'info, TokenAccount>>,
    /// CHECK: the first slot's address; it holds no data.
    #[account(seeds = [SLOT_SEED, room.key().as_ref(), &[0]], bump)]
    pub first_slot: UncheckedAccount<'info>,
    /// CHECK: the first slot's USDC account, by address; created here.
    #[account(mut)]
    pub first_slot_usdc: UncheckedAccount<'info>,
    /// CHECK: the second slot's address; it holds no data.
    #[account(seeds = [SLOT_SEED, room.key().as_ref(), &[1]], bump)]
    pub second_slot: UncheckedAccount<'info>,
    /// CHECK: the second slot's USDC account, by address; created here.
    #[account(mut)]
    pub second_slot_usdc: UncheckedAccount<'info>,
    #[account(address = room.parties.usdc_mint @ RoomError::WrongMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

pub(crate) fn join_room(ctx: Context<JoinRoom>, mint: Pubkey) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    require_plain_wallet_at_top_level(&ctx.accounts.player)?;
    let second = Seat {
        player: ctx.accounts.player.key(),
        mint,
    };
    let reserve = ctx.accounts.room.lock(second, now)?;
    require!(
        ctx.accounts.pool_usdc.amount >= reserve,
        RoomError::PoolCannotBackRoom
    );
    ctx.accounts.pool.reserve(reserve)?;
    let a = &ctx.accounts;
    transfer(
        &a.token_program,
        &a.usdc_mint,
        a.player_usdc.to_account_info(),
        a.vault.to_account_info(),
        a.player.to_account_info(),
        &[],
        a.room.entry,
    )?;
    let slots = [
        (&a.first_slot, &a.first_slot_usdc, 0u8),
        (&a.second_slot, &a.second_slot_usdc, 1u8),
    ];
    for (slot, slot_usdc, index) in slots {
        usdc_account_of(
            &a.server,
            slot,
            slot_usdc,
            &a.usdc_mint,
            &a.associated_token_program,
            &a.token_program,
            &a.system_program,
        )?;
        pay_from_vault(
            &a.room,
            &a.vault,
            &a.usdc_mint,
            slot_usdc.to_account_info(),
            &a.token_program,
            a.room.price(index)?,
        )?;
    }
    pay_from_pool(
        &a.pool,
        &a.pool_usdc,
        &a.usdc_mint,
        a.vault.to_account_info(),
        &a.token_program,
        reserve,
    )?;
    emit!(RoomLocked {
        room: a.room.room,
        player: second.player,
        reserve
    });
    Ok(())
}

#[derive(Accounts)]
#[instruction(index: u8)]
pub struct PaySlot<'info> {
    #[account(address = room.parties.server @ RoomError::NotTheServer)]
    pub server: Signer<'info>,
    #[account(mut, seeds = [ROOM_SEED, room.room.as_ref()], bump = room.bump)]
    pub room: Box<Account<'info, Room>>,
    /// CHECK: the slot's address; it holds no data and signs for its USDC.
    #[account(seeds = [SLOT_SEED, room.key().as_ref(), &[index]], bump)]
    pub slot: UncheckedAccount<'info>,
    #[account(mut, address = get_associated_token_address(&slot.key(), &room.parties.usdc_mint))]
    pub slot_usdc: Box<Account<'info, TokenAccount>>,
    #[account(mut, address = room.parties.vault_treasury @ RoomError::PackNotForVault)]
    pub vault_treasury: Box<Account<'info, TokenAccount>>,
    #[account(address = room.parties.usdc_mint @ RoomError::WrongMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
    /// CHECK: the instructions sysvar, by address.
    #[account(address = anchor_lang::solana_program::sysvar::instructions::ID)]
    pub instructions: UncheckedAccount<'info>,
}

struct Payment {
    signer: Pubkey,
    pack_message: Vec<u8>,
    memo: Vec<u8>,
}

/// The transaction is exactly: compute budget instructions, the Vault's signature over its pack message, the Pack's
/// memo, this payment. The Vault opens a Pack only for a payment that carries its memo at the top level.
fn read_payment(instructions: &AccountInfo) -> Result<Payment> {
    require!(
        get_stack_height() == TRANSACTION_LEVEL_STACK_HEIGHT,
        RoomError::NotTopLevel
    );
    let unexpected = || error!(RoomError::UnexpectedInstruction);
    let current = usize::from(load_current_index_checked(instructions)?);
    let at = |i: usize| load_instruction_at_checked(i, instructions).ok();
    let mut index = 0usize;
    let mut ix = at(index).ok_or_else(unexpected)?;
    while ix.program_id == COMPUTE_BUDGET_PROGRAM {
        index = index.saturating_add(1);
        ix = at(index).ok_or_else(unexpected)?;
    }
    require_keys_eq!(
        ix.program_id,
        ED25519_PROGRAM,
        RoomError::UnexpectedInstruction
    );
    let (signer, pack_message) =
        ed25519_signed(&ix.data).map_err(|_| error!(RoomError::PackNotSignedByVault))?;
    let (signer, pack_message) = (Pubkey::new_from_array(signer), pack_message.to_vec());
    let memo = at(index.saturating_add(1)).ok_or_else(unexpected)?;
    require!(
        memo.program_id == MEMO_PROGRAM && memo.accounts.is_empty(),
        RoomError::UnexpectedInstruction
    );
    let pay_index = index.saturating_add(2);
    let pay = at(pay_index).ok_or_else(unexpected)?;
    require!(
        pay.program_id == crate::ID
            && pay.data.get(..8) == Some(crate::instruction::PaySlot::DISCRIMINATOR)
            && pay_index == current
            && at(pay_index.saturating_add(1)).is_none(),
        RoomError::UnexpectedInstruction
    );
    Ok(Payment {
        signer,
        pack_message,
        memo: memo.data,
    })
}

pub(crate) fn pay_slot(ctx: Context<PaySlot>, index: u8) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let payment = read_payment(&ctx.accounts.instructions)?;
    let pack = parse_pack_message(&payment.pack_message)?;
    let room_key = ctx.accounts.room.key();
    let price = ctx.accounts.room.pay(index, pack.memo, now)?;
    let a = &ctx.accounts;
    require!(
        payment.signer == pack.fee_payer && pack.fee_payer == a.room.parties.vault_signer,
        RoomError::PackNotSignedByVault
    );
    require!(
        pack.requester == a.slot.key() && pack.source == a.slot_usdc.key(),
        RoomError::PackNotForSlot
    );
    require_keys_eq!(pack.mint, a.room.parties.usdc_mint, RoomError::WrongMint);
    require_keys_eq!(
        pack.destination,
        a.room.parties.vault_treasury,
        RoomError::PackNotForVault
    );
    require!(pack.amount == price, RoomError::PackPriceMismatch);
    require!(payment.memo == pack.memo, RoomError::MemoMismatch);
    transfer(
        &a.token_program,
        &a.usdc_mint,
        a.slot_usdc.to_account_info(),
        a.vault_treasury.to_account_info(),
        a.slot.to_account_info(),
        &[SLOT_SEED, room_key.as_ref(), &[index], &[ctx.bumps.slot]],
        price,
    )?;
    emit!(SlotPaid {
        room: a.room.room,
        index,
        price
    });
    Ok(())
}

#[derive(Accounts)]
pub struct RequestRoomAssignment<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [ROOM_SEED, room.room.as_ref()], bump = room.bump)]
    pub room: Box<Account<'info, Room>>,
    #[account(
        init,
        payer = payer,
        space = 8 + Allocation::INIT_SPACE,
        seeds = [ALLOCATION_SEED, &[KIND_FUNDED], room.room.as_ref()],
        bump
    )]
    pub allocation: Box<Account<'info, Allocation>>,
    /// CHECK: this program's signing address for the VRF program; it holds nothing.
    #[account(address = vrf::PROGRAM_IDENTITY)]
    pub program_identity: UncheckedAccount<'info>,
    /// CHECK: the VRF program's queue, which it reads and writes itself.
    #[account(mut, address = vrf::QUEUE @ RoomError::WrongQueue)]
    pub oracle_queue: UncheckedAccount<'info>,
    /// CHECK: the VRF program, by address.
    #[account(address = vrf::VRF_PROGRAM)]
    pub vrf_program: UncheckedAccount<'info>,
    /// CHECK: the slot hashes sysvar, by address.
    #[account(address = anchor_lang::solana_program::sysvar::slot_hashes::ID)]
    pub slot_hashes: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

/// The room's one request for a result: its Allocation is created already requested, so no second request and no other roster can
/// ever stand at its address.
pub(crate) fn request_room_assignment(ctx: Context<RequestRoomAssignment>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let terms = ctx.accounts.room.request(now)?;
    let terms_hash = terms.hash()?;
    ctx.accounts.allocation.set_inner(Allocation {
        bump: ctx.bumps.allocation,
        state: State::Requested,
        terms,
        terms_hash,
        frozen_by: ctx.accounts.payer.key(),
        frozen_at: now,
        requested_at: now,
        randomness: [0; 32],
        bit: 0,
        ended_at: 0,
    });
    let mut callback_args = terms.room.to_vec();
    callback_args.extend_from_slice(&terms_hash);
    let request = vrf::request(
        ctx.accounts.payer.key(),
        terms_hash,
        crate::instruction::AcceptAssignment::DISCRIMINATOR,
        ctx.accounts.allocation.key(),
        callback_args,
    )?;
    invoke_signed(
        &request,
        &[
            ctx.accounts.payer.to_account_info(),
            ctx.accounts.program_identity.to_account_info(),
            ctx.accounts.oracle_queue.to_account_info(),
            ctx.accounts.system_program.to_account_info(),
            ctx.accounts.slot_hashes.to_account_info(),
        ],
        &[&[vrf::IDENTITY_SEED, &[vrf::PROGRAM_IDENTITY_BUMP]]],
    )?;
    emit!(RosterFrozen {
        room: terms.room,
        terms_hash
    });
    emit!(AssignmentRequested {
        room: terms.room,
        terms_hash
    });
    Ok(())
}

#[derive(Accounts)]
pub struct UnwindRoom<'info> {
    #[account(mut, seeds = [ROOM_SEED, room.room.as_ref()], bump = room.bump)]
    pub room: Box<Account<'info, Room>>,
    /// The room's Allocation, once its result was requested.
    #[account(seeds = [ALLOCATION_SEED, &[KIND_FUNDED], room.room.as_ref()], bump = allocation.bump)]
    pub allocation: Option<Box<Account<'info, Allocation>>>,
    #[account(seeds = [POOL_SEED], bump = pool.bump)]
    pub pool: Box<Account<'info, MysteryPool>>,
    #[account(mut, seeds = [POOL_USDC_SEED], bump)]
    pub pool_usdc: Box<Account<'info, TokenAccount>>,
    /// CHECK: the first slot's address; it holds no data.
    #[account(seeds = [SLOT_SEED, room.key().as_ref(), &[0]], bump)]
    pub first_slot: UncheckedAccount<'info>,
    #[account(mut, address = get_associated_token_address(&first_slot.key(), &room.parties.usdc_mint))]
    pub first_slot_usdc: Box<Account<'info, TokenAccount>>,
    /// CHECK: the second slot's address; it holds no data.
    #[account(seeds = [SLOT_SEED, room.key().as_ref(), &[1]], bump)]
    pub second_slot: UncheckedAccount<'info>,
    #[account(mut, address = get_associated_token_address(&second_slot.key(), &room.parties.usdc_mint))]
    pub second_slot_usdc: Box<Account<'info, TokenAccount>>,
    #[account(address = room.parties.usdc_mint @ RoomError::WrongMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
}

/// Ends a room that got no Assignment: each seat is owed its entry out of the reserve, and what the slots never
/// spent goes back to the pool. Anyone may call it.
pub(crate) fn unwind_room(ctx: Context<UnwindRoom>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let Unwound { unspent } = match &ctx.accounts.allocation {
        Some(allocation) => ctx.accounts.room.unwind_unassigned(allocation, now)?,
        None => ctx.accounts.room.unwind_locked(now)?,
    };
    let a = &ctx.accounts;
    let room_key = a.room.key();
    let slots = [
        (&a.first_slot, &a.first_slot_usdc, 0u8, ctx.bumps.first_slot),
        (
            &a.second_slot,
            &a.second_slot_usdc,
            1u8,
            ctx.bumps.second_slot,
        ),
    ];
    for ((slot, slot_usdc, index, bump), amount) in slots.into_iter().zip(unspent) {
        transfer(
            &a.token_program,
            &a.usdc_mint,
            slot_usdc.to_account_info(),
            a.pool_usdc.to_account_info(),
            slot.to_account_info(),
            &[SLOT_SEED, room_key.as_ref(), &[index], &[bump]],
            amount,
        )?;
    }
    emit!(RoomUnwound {
        room: a.room.room,
        unspent
    });
    Ok(())
}

#[derive(Accounts)]
#[instruction(seat: u8)]
pub struct PayOwed<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [ROOM_SEED, room.room.as_ref()], bump = room.bump)]
    pub room: Box<Account<'info, Room>>,
    #[account(mut, seeds = [ROOM_VAULT_SEED, room.key().as_ref()], bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, seeds = [POOL_SEED], bump = pool.bump)]
    pub pool: Box<Account<'info, MysteryPool>>,
    /// CHECK: the seat's wallet, compared with the room's seat.
    pub player: UncheckedAccount<'info>,
    /// CHECK: the seat's USDC account, by address; created here when it is gone.
    #[account(mut)]
    pub player_usdc: UncheckedAccount<'info>,
    #[account(address = room.parties.usdc_mint @ RoomError::WrongMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

pub(crate) fn pay_owed(ctx: Context<PayOwed>, seat: u8) -> Result<()> {
    let (player, amount) = ctx.accounts.room.pay_owed(seat)?;
    ctx.accounts.pool.release(amount)?;
    let a = &ctx.accounts;
    require_keys_eq!(a.player.key(), player, RoomError::NotThisSeat);
    usdc_account_of(
        &a.payer,
        &a.player,
        &a.player_usdc,
        &a.usdc_mint,
        &a.associated_token_program,
        &a.token_program,
        &a.system_program,
    )?;
    pay_from_vault(
        &a.room,
        &a.vault,
        &a.usdc_mint,
        a.player_usdc.to_account_info(),
        &a.token_program,
        amount,
    )?;
    emit!(OwedPaid {
        room: a.room.room,
        seat,
        amount
    });
    Ok(())
}

/// The accounts every Core handover reads: the slot, its Card and where the Card goes.
#[derive(Accounts)]
#[instruction(index: u8)]
pub struct HandOverCore<'info> {
    /// Whoever sends the handover; it pays what the Core program charges.
    #[account(mut)]
    pub caller: Signer<'info>,
    #[account(mut, seeds = [ROOM_SEED, room.room.as_ref()], bump = room.bump)]
    pub room: Box<Account<'info, Room>>,
    #[account(seeds = [ALLOCATION_SEED, &[KIND_FUNDED], room.room.as_ref()], bump = allocation.bump)]
    pub allocation: Option<Box<Account<'info, Allocation>>>,
    /// CHECK: the slot's address; it holds no data and signs for its Card.
    #[account(seeds = [SLOT_SEED, room.key().as_ref(), &[index]], bump)]
    pub slot: UncheckedAccount<'info>,
    /// CHECK: read strictly as a Core asset the slot owns, in the room's collection.
    #[account(mut)]
    pub card: UncheckedAccount<'info>,
    /// CHECK: the Vault's Core collection the room copied when it opened.
    #[account(address = room.parties.collection @ RoomError::CardNotTheVaults)]
    pub collection: UncheckedAccount<'info>,
    /// CHECK: compared with the wallet the rule names: the assignee, or Kasor's Treasury.
    pub recipient: UncheckedAccount<'info>,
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
    /// CHECK: the Core program, by address.
    #[account(address = CORE_PROGRAM)]
    pub core_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

impl<'info> HandOverCore<'info> {
    fn allocation(&self) -> Result<&Allocation> {
        self.allocation
            .as_deref()
            .map(|allocation| &**allocation)
            .ok_or_else(|| error!(RoomError::NotAssigned))
    }

    /// The Card must be one the slot's address owns, of the Vault's collection, with nothing on it a pulled Card
    /// does not carry.
    fn check_card(&self) -> Result<()> {
        let card = read_card(&self.card).map_err(|_| error!(RoomError::CardNotReadable))?;
        require_keys_eq!(card.owner, self.slot.key(), RoomError::CardNotInSlot);
        require_keys_eq!(
            card.collection,
            self.collection.key(),
            RoomError::CardNotTheVaults
        );
        Ok(())
    }

    fn send_card(&self, index: u8, slot_bump: u8, to: Pubkey) -> Result<()> {
        require_keys_eq!(self.recipient.key(), to, RoomError::WrongRecipient);
        let room_key = self.room.key();
        Transfer {
            core_program: &self.core_program.to_account_info(),
            asset: &self.card.to_account_info(),
            collection: &self.collection.to_account_info(),
            payer: &self.caller.to_account_info(),
            authority: &self.slot.to_account_info(),
            new_owner: &self.recipient.to_account_info(),
            system_program: &self.system_program.to_account_info(),
        }
        .invoke(&[&[SLOT_SEED, room_key.as_ref(), &[index], &[slot_bump]]])
        .map_err(|_| error!(RoomError::CardTransferRefused))
    }
}

pub(crate) fn deliver_core(ctx: Context<HandOverCore>, index: u8) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    ctx.accounts.check_card()?;
    let allocation = ctx.accounts.allocation()?.clone();
    let (assignee, price) = ctx.accounts.room.deliver(
        index,
        ctx.accounts.card.key(),
        ctx.accounts.caller.key(),
        &allocation,
        now,
    )?;
    ctx.accounts.pool.release(price)?;
    let a = &ctx.accounts;
    a.send_card(index, ctx.bumps.slot, assignee)?;
    pay_from_vault(
        &a.room,
        &a.vault,
        &a.usdc_mint,
        a.pool_usdc.to_account_info(),
        &a.token_program,
        price,
    )?;
    emit!(CardHandedOver {
        room: a.room.room,
        index,
        card: a.card.key(),
        to: assignee
    });
    Ok(())
}

pub(crate) fn swap_back_core(ctx: Context<HandOverCore>, index: u8) -> Result<()> {
    ctx.accounts.check_card()?;
    let allocation = ctx.accounts.allocation()?.clone();
    let assignee = ctx.accounts.caller.key();
    let price =
        ctx.accounts
            .room
            .swap_back(index, ctx.accounts.card.key(), assignee, &allocation)?;
    let a = &ctx.accounts;
    let caller_usdc = a
        .caller_usdc
        .as_ref()
        .ok_or_else(|| error!(RoomError::NotTheSeatsUsdcAccount))?;
    transfer(
        &a.token_program,
        &a.usdc_mint,
        caller_usdc.to_account_info(),
        a.pool_usdc.to_account_info(),
        a.caller.to_account_info(),
        &[],
        price,
    )?;
    a.send_card(index, ctx.bumps.slot, assignee)?;
    emit!(CardHandedOver {
        room: a.room.room,
        index,
        card: a.card.key(),
        to: assignee
    });
    Ok(())
}

pub(crate) fn release_core(ctx: Context<HandOverCore>, index: u8) -> Result<()> {
    ctx.accounts.check_card()?;
    let (card, caller) = (ctx.accounts.card.key(), ctx.accounts.caller.key());
    let treasury = ctx.accounts.room.release_card(index, card, caller)?;
    let a = &ctx.accounts;
    a.send_card(index, ctx.bumps.slot, treasury)?;
    emit!(CardHandedOver {
        room: a.room.room,
        index,
        card: a.card.key(),
        to: treasury
    });
    Ok(())
}

#[derive(Accounts)]
pub struct Compensate<'info> {
    #[account(mut, seeds = [ROOM_SEED, room.room.as_ref()], bump = room.bump)]
    pub room: Box<Account<'info, Room>>,
    #[account(seeds = [ALLOCATION_SEED, &[KIND_FUNDED], room.room.as_ref()], bump = allocation.bump)]
    pub allocation: Box<Account<'info, Allocation>>,
}

pub(crate) fn compensate(ctx: Context<Compensate>, index: u8) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let a = ctx.accounts;
    a.room.compensate(index, &a.allocation, now)?;
    emit!(SlotCompensated {
        room: a.room.room,
        index
    });
    Ok(())
}

#[derive(Accounts)]
pub struct GiveUp<'info> {
    pub assignee: Signer<'info>,
    #[account(mut, seeds = [ROOM_SEED, room.room.as_ref()], bump = room.bump)]
    pub room: Box<Account<'info, Room>>,
    #[account(seeds = [ALLOCATION_SEED, &[KIND_FUNDED], room.room.as_ref()], bump = allocation.bump)]
    pub allocation: Box<Account<'info, Allocation>>,
}

pub(crate) fn give_up(ctx: Context<GiveUp>, index: u8) -> Result<()> {
    let a = ctx.accounts;
    a.room.give_up(index, a.assignee.key(), &a.allocation)
}

#[derive(Accounts)]
#[instruction(index: u8)]
pub struct SweepSlot<'info> {
    #[account(seeds = [ROOM_SEED, room.room.as_ref()], bump = room.bump)]
    pub room: Box<Account<'info, Room>>,
    /// CHECK: the slot's address; it holds no data and signs for its USDC.
    #[account(seeds = [SLOT_SEED, room.key().as_ref(), &[index]], bump)]
    pub slot: UncheckedAccount<'info>,
    #[account(mut, address = get_associated_token_address(&slot.key(), &room.parties.usdc_mint))]
    pub slot_usdc: Box<Account<'info, TokenAccount>>,
    #[account(mut, seeds = [POOL_USDC_SEED], bump)]
    pub pool_usdc: Box<Account<'info, TokenAccount>>,
    #[account(address = room.parties.usdc_mint @ RoomError::WrongMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
}

/// A refund from the Vault, or anything else that reaches a slot's USDC account once its entry is spent, is Kasor's:
/// it goes to the pool, never to a Player. Anyone may call it, as often as something arrives.
pub(crate) fn sweep_slot(ctx: Context<SweepSlot>, index: u8) -> Result<()> {
    let a = &ctx.accounts;
    a.room.slot_is_spent(index)?;
    let room_key = a.room.key();
    transfer(
        &a.token_program,
        &a.usdc_mint,
        a.slot_usdc.to_account_info(),
        a.pool_usdc.to_account_info(),
        a.slot.to_account_info(),
        &[SLOT_SEED, room_key.as_ref(), &[index], &[ctx.bumps.slot]],
        a.slot_usdc.amount,
    )
}

#[derive(Accounts)]
pub struct SweepRoom<'info> {
    #[account(seeds = [ROOM_SEED, room.room.as_ref()], bump = room.bump)]
    pub room: Box<Account<'info, Room>>,
    #[account(mut, seeds = [ROOM_VAULT_SEED, room.key().as_ref()], bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, seeds = [POOL_USDC_SEED], bump)]
    pub pool_usdc: Box<Account<'info, TokenAccount>>,
    #[account(address = room.parties.usdc_mint @ RoomError::WrongMint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
}

/// Whatever a room's vault holds beyond what the room recorded goes to the pool.
pub(crate) fn sweep_room(ctx: Context<SweepRoom>) -> Result<()> {
    let a = &ctx.accounts;
    let surplus = a.vault.amount.saturating_sub(a.room.vault_keeps());
    pay_from_vault(
        &a.room,
        &a.vault,
        &a.usdc_mint,
        a.pool_usdc.to_account_info(),
        &a.token_program,
        surplus,
    )
}

#[event]
pub struct RoomOpened {
    pub room: [u8; 32],
    pub player: Pubkey,
}

#[event]
pub struct RoomClosed {
    pub room: [u8; 32],
}

#[event]
pub struct RoomLocked {
    pub room: [u8; 32],
    pub player: Pubkey,
    pub reserve: u64,
}

#[event]
pub struct SlotPaid {
    pub room: [u8; 32],
    pub index: u8,
    pub price: u64,
}

#[event]
pub struct RoomUnwound {
    pub room: [u8; 32],
    pub unspent: [u64; 2],
}

#[event]
pub struct OwedPaid {
    pub room: [u8; 32],
    pub seat: u8,
    pub amount: u64,
}

#[event]
pub struct SlotCompensated {
    pub room: [u8; 32],
    pub index: u8,
}

#[event]
pub struct CardHandedOver {
    pub room: [u8; 32],
    pub index: u8,
    pub card: Pubkey,
    pub to: Pubkey,
}
