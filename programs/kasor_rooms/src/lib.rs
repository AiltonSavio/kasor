//! Devnet pilot for Mystery Pack Rooms. A room's two seats, two Packs and cutoff are frozen in an Allocation; one
//! MagicBlock VRF result, accepted once before the cutoff, assigns one Pack to each seat (ADR 0025). A fixture
//! roster holds no funds. A funded room (`room`, `funded`, `pool`; ADR 0026) holds two entries and a reserve, pays
//! the Vault for both Packs before its result is requested, and hands each Card or its Pack's price to its assignee.
//! A Pack Battle (`value`; ADR 0030) is a funded room of the same Pack twice: the higher signed value wins both Cards.
use anchor_lang::{prelude::*, solana_program::program::invoke_signed, Discriminator};

pub mod funded;
pub mod handover;
pub mod pack_message;
pub mod pool;
pub mod room;
pub mod terms;
pub mod value;
pub mod vrf;

pub use funded::*;
pub use handover::*;
pub use kasor::compressed_asset::CompressedLeaf;
pub use pool::*;
pub use terms::{bit_of, pack_of_seat, Pack, Seat, Terms};
pub use value::*;

declare_id!("82mt8coDzaqcRqL4QuM9tTYZUaDSo2bY7dqFmjm2m1HM");

/// An Allocation's address comes from this seed, its roster's kind and its room: a fixture can never hold the address
/// of a room of another kind.
pub const ALLOCATION_SEED: &[u8] = b"allocation";

#[program]
pub mod kasor_rooms {
    use super::*;

    /// Freezes a room's seats, Packs and cutoff. Nothing can change them afterwards.
    pub fn freeze_roster(ctx: Context<FreezeRoster>, terms: Terms) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        terms.check(now)?;
        let terms_hash = terms.hash()?;
        ctx.accounts.allocation.set_inner(Allocation {
            bump: ctx.bumps.allocation,
            state: State::Frozen,
            terms,
            terms_hash,
            frozen_by: ctx.accounts.payer.key(),
            frozen_at: now,
            requested_at: 0,
            randomness: [0; 32],
            bit: 0,
            ended_at: 0,
        });
        emit!(RosterFrozen {
            room: terms.room,
            terms_hash
        });
        Ok(())
    }

    /// Asks the VRF program for the room's one result. `terms_hash` is the roster the caller saw.
    pub fn request_assignment(ctx: Context<RequestAssignment>, terms_hash: [u8; 32]) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let allocation = &mut ctx.accounts.allocation;
        allocation.request(terms_hash, now)?;
        let mut callback_args = allocation.terms.room.to_vec();
        callback_args.extend_from_slice(&terms_hash);
        let request = vrf::request(
            ctx.accounts.payer.key(),
            terms_hash,
            instruction::AcceptAssignment::DISCRIMINATOR,
            allocation.key(),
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
        emit!(AssignmentRequested {
            room: allocation.terms.room,
            terms_hash
        });
        Ok(())
    }

    /// The VRF program's answer. `room` and `terms_hash` are the request's own, handed back with the result.
    pub fn accept_assignment(
        ctx: Context<AcceptAssignment>,
        randomness: [u8; 32],
        room: [u8; 32],
        terms_hash: [u8; 32],
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let allocation = &mut ctx.accounts.allocation;
        allocation.accept(room, terms_hash, randomness, now)?;
        emit!(PacksAssigned {
            room,
            terms_hash,
            randomness,
            bit: allocation.bit
        });
        Ok(())
    }

    /// Ends a room whose cutoff passed with no accepted result. Anyone may call it.
    pub fn expire(ctx: Context<Expire>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let allocation = &mut ctx.accounts.allocation;
        allocation.expire(now)?;
        emit!(RoomExpired {
            room: allocation.terms.room,
            terms_hash: allocation.terms_hash
        });
        Ok(())
    }

    /// Creates the Mystery pool. Only the program's upgrade authority may.
    pub fn init_pool(ctx: Context<InitPool>, settings: PoolSettings) -> Result<()> {
        pool::init_pool(ctx, settings)
    }

    pub fn set_pool(ctx: Context<SetPool>, settings: PoolSettings, admin: Pubkey) -> Result<()> {
        pool::set_pool(ctx, settings, admin)
    }

    pub fn fund_pool(ctx: Context<FundPool>, amount: u64) -> Result<()> {
        pool::fund_pool(ctx, amount)
    }

    pub fn withdraw_pool(ctx: Context<WithdrawPool>, amount: u64) -> Result<()> {
        pool::withdraw_pool(ctx, amount)
    }

    /// The first seat pays its entry and the room waits for a second.
    pub fn open_room(
        ctx: Context<OpenRoom>,
        room_id: [u8; 32],
        packs: [Pack; 2],
        entry: u64,
        mint: Pubkey,
    ) -> Result<()> {
        funded::open_room(ctx, room_id, packs, entry, mint)
    }

    /// The first seat of a Pack Battle pays its entry, the price of the one Pack both seats buy.
    pub fn open_battle(
        ctx: Context<OpenRoom>,
        room_id: [u8; 32],
        pack: Pack,
        mint: Pubkey,
    ) -> Result<()> {
        funded::open_battle(ctx, room_id, pack, mint)
    }

    pub fn leave_room(ctx: Context<LeaveRoom>) -> Result<()> {
        funded::leave_room(ctx)
    }

    pub fn expire_room(ctx: Context<ExpireRoom>) -> Result<()> {
        funded::expire_room(ctx)
    }

    /// The second seat pays its entry: the room locks and the pool backs it.
    pub fn join_room(ctx: Context<JoinRoom>, mint: Pubkey) -> Result<()> {
        funded::join_room(ctx, mint)
    }

    pub fn join_battle(ctx: Context<JoinRoom>, mint: Pubkey) -> Result<()> {
        funded::join_battle(ctx, mint)
    }

    /// Writes the Vault's signed price for the Card a Battle's slot gave. Anyone may bring it.
    pub fn record_value(
        ctx: Context<RecordValue>,
        index: u8,
        signed: SignedPrice,
        ed25519_index: u16,
    ) -> Result<()> {
        value::record_value(ctx, index, signed, ed25519_index)
    }

    /// Pays the Vault for one slot's Pack, with the Vault's own signed message for that slot.
    pub fn pay_slot(ctx: Context<PaySlot>, index: u8) -> Result<()> {
        funded::pay_slot(ctx, index)
    }

    pub fn request_room_assignment(ctx: Context<RequestRoomAssignment>) -> Result<()> {
        funded::request_room_assignment(ctx)
    }

    pub fn unwind_room(ctx: Context<UnwindRoom>) -> Result<()> {
        funded::unwind_room(ctx)
    }

    pub fn pay_owed(ctx: Context<PayOwed>, seat: u8) -> Result<()> {
        funded::pay_owed(ctx, seat)
    }

    /// Hands a paid slot's Core Card to its assignee, up to the slot's limit.
    pub fn deliver_core(ctx: Context<HandOverCore>, index: u8) -> Result<()> {
        handover::deliver_core(ctx, index)
    }

    /// Past its limit a paid slot owes its Pack's price to its assignee.
    pub fn compensate(ctx: Context<Compensate>, index: u8) -> Result<()> {
        funded::compensate(ctx, index)
    }

    /// A compensated assignee pays the price back and takes the Card.
    pub fn swap_back_core(ctx: Context<HandOverCore>, index: u8) -> Result<()> {
        handover::swap_back_core(ctx, index)
    }

    pub fn give_up(ctx: Context<GiveUp>, index: u8) -> Result<()> {
        funded::give_up(ctx, index)
    }

    /// Sends Kasor's Treasury a Card nobody is assigned.
    pub fn release_core(ctx: Context<HandOverCore>, index: u8) -> Result<()> {
        handover::release_core(ctx, index)
    }

    /// Hands a paid slot's pNFT to its assignee, up to the slot's limit.
    pub fn deliver_pnft(ctx: Context<HandOverPnft>, index: u8) -> Result<()> {
        handover::deliver_pnft(ctx, index)
    }

    /// Fixes a pNFT to its slot for an assignee whose own account refuses it; the slot never pays cash after.
    pub fn hold_pnft(ctx: Context<HoldPnft>, index: u8) -> Result<()> {
        handover::hold_pnft(ctx, index)
    }

    /// Sends a held pNFT to its assignee, or where the assignee signs for.
    pub fn send_pnft(ctx: Context<HandOverPnft>, index: u8) -> Result<()> {
        handover::send_pnft(ctx, index)
    }

    pub fn swap_back_pnft(ctx: Context<HandOverPnft>, index: u8) -> Result<()> {
        handover::swap_back_pnft(ctx, index)
    }

    pub fn release_pnft(ctx: Context<HandOverPnft>, index: u8) -> Result<()> {
        handover::release_pnft(ctx, index)
    }

    /// The Legacy NFT's steps are the pNFT's.
    pub fn deliver_legacy(ctx: Context<HandOverLegacy>, index: u8) -> Result<()> {
        handover::deliver_legacy(ctx, index)
    }

    pub fn hold_legacy(ctx: Context<HoldLegacy>, index: u8) -> Result<()> {
        handover::hold_legacy(ctx, index)
    }

    pub fn send_legacy(ctx: Context<HandOverLegacy>, index: u8) -> Result<()> {
        handover::send_legacy(ctx, index)
    }

    pub fn swap_back_legacy(ctx: Context<HandOverLegacy>, index: u8) -> Result<()> {
        handover::swap_back_legacy(ctx, index)
    }

    pub fn release_legacy(ctx: Context<HandOverLegacy>, index: u8) -> Result<()> {
        handover::release_legacy(ctx, index)
    }

    /// A compressed Card moves in one step and cannot be refused, so it is never held. The remaining accounts are
    /// the leaf's proof.
    pub fn deliver_compressed<'info>(
        ctx: Context<'_, '_, 'info, 'info, HandOverCompressed<'info>>,
        index: u8,
        leaf: CompressedLeaf,
    ) -> Result<()> {
        handover::deliver_compressed(ctx, index, leaf)
    }

    pub fn swap_back_compressed<'info>(
        ctx: Context<'_, '_, 'info, 'info, HandOverCompressed<'info>>,
        index: u8,
        leaf: CompressedLeaf,
    ) -> Result<()> {
        handover::swap_back_compressed(ctx, index, leaf)
    }

    pub fn release_compressed<'info>(
        ctx: Context<'_, '_, 'info, 'info, HandOverCompressed<'info>>,
        index: u8,
        leaf: CompressedLeaf,
    ) -> Result<()> {
        handover::release_compressed(ctx, index, leaf)
    }

    pub fn sweep_slot(ctx: Context<SweepSlot>, index: u8) -> Result<()> {
        funded::sweep_slot(ctx, index)
    }

    pub fn sweep_room(ctx: Context<SweepRoom>) -> Result<()> {
        funded::sweep_room(ctx)
    }
}

#[derive(AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, Debug, PartialEq, Eq)]
pub enum State {
    Frozen,
    Requested,
    Assigned,
    Expired,
}

#[account]
#[derive(InitSpace)]
pub struct Allocation {
    pub bump: u8,
    pub state: State,
    pub terms: Terms,
    pub terms_hash: [u8; 32],
    pub frozen_by: Pubkey,
    pub frozen_at: i64,
    pub requested_at: i64,
    pub randomness: [u8; 32],
    pub bit: u8,
    /// When the result was accepted or the room expired.
    pub ended_at: i64,
}

impl Allocation {
    /// An assigned or expired room takes nothing more.
    fn open(&self) -> Result<()> {
        require!(self.state != State::Assigned, RoomError::AlreadyAssigned);
        require!(self.state != State::Expired, RoomError::AlreadyExpired);
        Ok(())
    }

    pub fn request(&mut self, terms_hash: [u8; 32], now: i64) -> Result<()> {
        self.open()?;
        require!(self.state == State::Frozen, RoomError::AlreadyRequested);
        require!(terms_hash == self.terms_hash, RoomError::RosterChanged);
        require!(
            self.terms.cutoff.saturating_sub(now) >= terms::ANSWER_TIME,
            RoomError::TooLateToRequest
        );
        self.state = State::Requested;
        self.requested_at = now;
        Ok(())
    }

    pub fn accept(
        &mut self,
        room: [u8; 32],
        terms_hash: [u8; 32],
        randomness: [u8; 32],
        now: i64,
    ) -> Result<()> {
        self.open()?;
        require!(self.state == State::Requested, RoomError::NotRequested);
        require!(
            room == self.terms.room && terms_hash == self.terms_hash,
            RoomError::WrongRoom
        );
        require!(now <= self.terms.cutoff, RoomError::PastCutoff);
        self.state = State::Assigned;
        self.randomness = randomness;
        self.bit = bit_of(&randomness);
        self.ended_at = now;
        Ok(())
    }

    pub fn expire(&mut self, now: i64) -> Result<()> {
        self.open()?;
        require!(now > self.terms.cutoff, RoomError::CutoffNotReached);
        self.state = State::Expired;
        self.ended_at = now;
        Ok(())
    }
}

#[derive(Accounts)]
#[instruction(terms: Terms)]
pub struct FreezeRoster<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(
        init,
        payer = payer,
        space = 8 + Allocation::INIT_SPACE,
        seeds = [ALLOCATION_SEED, &[terms.kind], terms.room.as_ref()],
        bump
    )]
    pub allocation: Account<'info, Allocation>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RequestAssignment<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(
        mut,
        seeds = [ALLOCATION_SEED, &[allocation.terms.kind], allocation.terms.room.as_ref()],
        bump = allocation.bump
    )]
    pub allocation: Account<'info, Allocation>,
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

#[derive(Accounts)]
pub struct AcceptAssignment<'info> {
    #[account(address = vrf::VRF_IDENTITY @ RoomError::NotTheVrfProgram)]
    pub vrf_program_identity: Signer<'info>,
    #[account(
        mut,
        seeds = [ALLOCATION_SEED, &[allocation.terms.kind], allocation.terms.room.as_ref()],
        bump = allocation.bump
    )]
    pub allocation: Account<'info, Allocation>,
}

#[derive(Accounts)]
pub struct Expire<'info> {
    #[account(
        mut,
        seeds = [ALLOCATION_SEED, &[allocation.terms.kind], allocation.terms.room.as_ref()],
        bump = allocation.bump
    )]
    pub allocation: Account<'info, Allocation>,
}

#[event]
pub struct RosterFrozen {
    pub room: [u8; 32],
    pub terms_hash: [u8; 32],
}

#[event]
pub struct AssignmentRequested {
    pub room: [u8; 32],
    pub terms_hash: [u8; 32],
}

#[event]
pub struct PacksAssigned {
    pub room: [u8; 32],
    pub terms_hash: [u8; 32],
    pub randomness: [u8; 32],
    pub bit: u8,
}

#[event]
pub struct RoomExpired {
    pub room: [u8; 32],
    pub terms_hash: [u8; 32],
}

#[error_code]
pub enum RoomError {
    #[msg("Only a fixture roster can be frozen: funded rooms are not open")]
    FundedRoomsNotOpen,
    #[msg("The roster names a rule version this program does not run")]
    UnknownRuleVersion,
    #[msg("Both seats name the same Player")]
    SamePlayerTwice,
    #[msg("A Pack's code must be visible ASCII padded with zeros")]
    PackNotNamed,
    #[msg("Both Packs are the same Pack")]
    SamePackTwice,
    #[msg("Two entries must pay for exactly the two Packs")]
    EntriesDoNotCoverPacks,
    #[msg("The cutoff must be ahead of now by a minute at least and an hour at most")]
    CutoffOutOfBounds,
    #[msg("The roster is not the one this room froze")]
    RosterChanged,
    #[msg("The room's result was already requested")]
    AlreadyRequested,
    #[msg("The room's Packs are already assigned")]
    AlreadyAssigned,
    #[msg("The room expired")]
    AlreadyExpired,
    #[msg("No result was requested for this room")]
    NotRequested,
    #[msg("The result belongs to another room or roster")]
    WrongRoom,
    #[msg("The cutoff has passed")]
    PastCutoff,
    #[msg("The cutoff has not passed")]
    CutoffNotReached,
    #[msg("The queue is not MagicBlock's base-layer queue")]
    WrongQueue,
    #[msg("The signer is not the VRF program's identity for this program")]
    NotTheVrfProgram,
    #[msg("Under a minute is left before the cutoff, too little for a result")]
    TooLateToRequest,
    #[msg("An amount does not fit")]
    Overflow,
    #[msg("A room has slots 0 and 1")]
    NoSuchSlot,
    #[msg("A room has seats 0 and 1")]
    NoSuchSeat,
    #[msg("The room's vault is recorded to hold less than this")]
    ReserveSpent,
    #[msg("The room is not waiting for its second entry")]
    RoomNotOpen,
    #[msg("The signer or wallet is not this seat's Player")]
    NotThisSeat,
    #[msg("The room is not locked and waiting for its result to be requested")]
    RoomNotLocked,
    #[msg("The slot's Pack is already paid for")]
    SlotAlreadyPaid,
    #[msg("The message is not exactly the Vault's payment for one Pack")]
    PackMalformed,
    #[msg("Both Packs must be paid for before the result is requested")]
    PacksNotPaid,
    #[msg("The room's result was not requested, or the room was unwound")]
    RoomNotRequested,
    #[msg("The room's Packs are not assigned")]
    NotAssigned,
    #[msg("Only Kasor's server or the slot's assignee hands its Card over")]
    NotServerOrAssignee,
    #[msg("The slot is not paid and waiting for its Card")]
    SlotNotPaid,
    #[msg("The slot's limit has passed: it can only be compensated")]
    PastLimit,
    #[msg("The slot's limit has not passed")]
    LimitNotReached,
    #[msg("The slot was not compensated, or its Card was already taken or signed away")]
    SlotNotCompensated,
    #[msg("The slot's Card is not Kasor's to take")]
    CardNotKasors,
    #[msg("The room owes this seat nothing")]
    NothingOwed,
    #[msg("The slot's USDC is still an entry")]
    SlotHoldsAnEntry,
    #[msg("A Pack costs more than the pool allows")]
    PackPriceTooHigh,
    #[msg("Only the program's upgrade authority creates the pool")]
    NotUpgradeAuthority,
    #[msg("The mint is not the pool's USDC")]
    WrongMint,
    #[msg("The signer is not the pool's admin")]
    NotPoolAdmin,
    #[msg("This instruction must be sent at the top level of a transaction")]
    NotTopLevel,
    #[msg("A seat is a plain wallet that signs its own entry")]
    SeatNotPlainWallet,
    #[msg("The account is not the wallet's USDC account")]
    NotTheSeatsUsdcAccount,
    #[msg("The signer is not Kasor's server")]
    NotTheServer,
    #[msg("New rooms are paused")]
    NewRoomsPaused,
    #[msg("The pool holds less than the room's reserve")]
    PoolCannotBackRoom,
    #[msg("The payment does not go to the Vault's treasury account")]
    PackNotForVault,
    #[msg("The transaction is not exactly the Vault's proof, the memo and the payment")]
    UnexpectedInstruction,
    #[msg("The pack message is not signed by the Vault")]
    PackNotSignedByVault,
    #[msg("The pack message was made for another buyer")]
    PackNotForSlot,
    #[msg("The pack message's amount is not the slot's price")]
    PackPriceMismatch,
    #[msg("The memo instruction is not the pack message's memo")]
    MemoMismatch,
    #[msg("The Card is not of the Vault's collection")]
    CardNotTheVaults,
    #[msg("The account is not a Card as the Vault mints it")]
    CardNotReadable,
    #[msg("The slot's address does not own the Card")]
    CardNotInSlot,
    #[msg("The Card's recipient is not the wallet the rule names")]
    WrongRecipient,
    #[msg("The Card's own program refused to move it")]
    CardTransferRefused,
    #[msg("The slot holds no Card that waits for its assignee")]
    SlotNotHeld,
    #[msg("The Card is not the one the slot holds")]
    NotTheHeldCard,
    #[msg("The recipient's own account for this Card cannot take it")]
    RecipientAccountUnusable,
    #[msg("A program or sysvar passed is not the one this Card's standard uses")]
    WrongProgram,
    #[msg("A Pack Battle has no draw and is joined by its own instruction")]
    NotForABattle,
    #[msg("The room is not a Pack Battle")]
    NotABattle,
    #[msg("A Battle's two Packs must come on the same terms")]
    PackTermsDiffer,
    #[msg("The Battle has not started, or it was unwound")]
    RoomNotInBattle,
    #[msg("The Battle no longer takes a value")]
    PastValueCutoff,
    #[msg("The slot's value is already written")]
    ValueAlreadyWritten,
    #[msg("A price of zero is no value")]
    NoValue,
    #[msg("Both values are not in and there is still time for them")]
    NotDecided,
    #[msg("The Card is not the one the slot's value was signed for")]
    NotTheValuedCard,
    #[msg("The policy is not the Vault's")]
    NotTheVaultsPolicy,
    #[msg("The price is not signed by the Vault for the Card this slot's Pack gave")]
    PriceNotSignedByVault,
}
