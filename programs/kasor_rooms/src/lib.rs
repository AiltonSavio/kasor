//! Devnet pilot for Mystery Pack Rooms. A room's two seats, two Packs and cutoff are frozen in an Allocation; one
//! MagicBlock VRF result, accepted once before the cutoff, assigns one Pack to each seat. The program holds no funds
//! and buys nothing: it only fixes who gets which Pack before either is opened.
use anchor_lang::{prelude::*, solana_program::program::invoke_signed, Discriminator};

pub mod terms;
pub mod vrf;

pub use terms::{bit_of, pack_of_seat, Pack, Seat, Terms};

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
}
