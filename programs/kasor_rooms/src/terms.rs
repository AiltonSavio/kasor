//! What a Mystery Pack Room freezes before its assignment is requested, and the rule that turns one random bit into
//! the two assignments. Nothing here reads an account or the clock, so the shared cases run it without a VM.
use anchor_lang::{prelude::*, solana_program::hash::hashv};

use crate::RoomError;

/// A roster made up for a test: it proves the assignment and can never stand for paid seats.
pub const KIND_FIXTURE: u8 = 0;
/// A roster of two paid seats. Only a funded Room creates its Allocation, with its request for a result (ADR 0026).
pub const KIND_FUNDED: u8 = 1;
pub const RULE_VERSION: u16 = 1;
/// The longest a frozen room may wait for its result, in seconds.
pub const MAX_WAIT: i64 = 3_600;
/// The least time a request must leave the oracle before the cutoff, in seconds. A request any later could only
/// expire the room.
pub const ANSWER_TIME: i64 = 60;
const TERMS_DOMAIN: &[u8] = b"kasor-rooms:terms:1";

#[derive(AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Seat {
    pub player: Pubkey,
    /// The community the seat plays for.
    pub mint: Pubkey,
}

#[derive(AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Pack {
    /// The Pack's catalog code in visible ASCII, padded with zeros.
    pub code: [u8; 32],
    /// In USDC base units.
    pub price: u64,
}

#[derive(AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Terms {
    pub kind: u8,
    pub rule_version: u16,
    pub room: [u8; 32],
    pub seats: [Seat; 2],
    pub packs: [Pack; 2],
    /// What each seat pays, in USDC base units.
    pub entry: u64,
    /// The last second a result is accepted; one second later the room can only expire.
    pub cutoff: i64,
}

impl Terms {
    pub fn check(&self, now: i64) -> Result<()> {
        require!(self.kind == KIND_FIXTURE, RoomError::FundedRoomsNotOpen);
        require!(
            self.rule_version == RULE_VERSION,
            RoomError::UnknownRuleVersion
        );
        require_keys_neq!(
            self.seats[0].player,
            self.seats[1].player,
            RoomError::SamePlayerTwice
        );
        check_packs(&self.packs, self.entry)?;
        require!(
            (ANSWER_TIME..=MAX_WAIT).contains(&self.cutoff.saturating_sub(now)),
            RoomError::CutoffOutOfBounds
        );
        Ok(())
    }

    pub fn hash(&self) -> Result<[u8; 32]> {
        Ok(hashv(&[TERMS_DOMAIN, &self.try_to_vec()?]).to_bytes())
    }
}

/// Two different, named Packs whose prices the two entries pay exactly.
pub fn check_packs(packs: &[Pack; 2], entry: u64) -> Result<()> {
    let [first, second] = packs;
    require!(
        named(&first.code) && named(&second.code),
        RoomError::PackNotNamed
    );
    require!(first.code != second.code, RoomError::SamePackTwice);
    let covered = first
        .price
        .checked_add(second.price)
        .is_some_and(|packs| entry.checked_mul(2) == Some(packs));
    require!(
        first.price > 0 && second.price > 0 && covered,
        RoomError::EntriesDoNotCoverPacks
    );
    Ok(())
}

/// A Battle's one Pack, which each seat buys: named, and at a price.
pub fn check_battle_pack(pack: &Pack) -> Result<()> {
    require!(named(&pack.code), RoomError::PackNotNamed);
    require!(pack.price > 0, RoomError::EntriesDoNotCoverPacks);
    Ok(())
}

/// A Pack's code is written one way only: visible ASCII first, then zeros to the end. Two codes that differ on chain
/// then never read as the same text.
fn named(code: &[u8; 32]) -> bool {
    let length = code.iter().position(|&byte| byte == 0).unwrap_or(32);
    let (text, padding) = code.split_at(length);
    !text.is_empty()
        && text.iter().all(u8::is_ascii_graphic)
        && padding.iter().all(|&byte| byte == 0)
}

/// The one bit a result contributes.
pub fn bit_of(randomness: &[u8; 32]) -> u8 {
    randomness[0] & 1
}

/// Which Pack a seat receives: zero gives the first Pack to the first seat, one reverses the pair.
pub fn pack_of_seat(bit: u8, seat: u8) -> u8 {
    (seat ^ bit) & 1
}
