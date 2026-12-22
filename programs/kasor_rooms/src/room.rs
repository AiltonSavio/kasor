//! A funded room: two entries, a reserve, and one slot per Pack (ADR 0026). A Mystery Pack Room gives its slots out by
//! one random result, a Pack Battle by the two Cards' values (ADR 0030). Everything here is the rule alone, with the
//! clock and the caller handed in: no account is read and no token moves, so each rule reads on its own. The
//! instructions in `funded`, `handover` and `value` move what these rules return.
use std::cmp::Ordering;

use anchor_lang::prelude::*;

use crate::{
    pack_message::{PACK_ID_LEN, PACK_MEMO_MAX},
    terms::{check_battle_pack, check_packs, KIND_FUNDED, RULE_VERSION},
    Allocation, Pack, RoomError, Seat, State, Terms,
};

pub const ROOM_SEED: &[u8] = b"room";
pub const ROOM_VAULT_SEED: &[u8] = b"room-usdc";
pub const SLOT_SEED: &[u8] = b"slot";

/// How long an open room waits for its second entry.
pub const JOIN_SECS: i64 = 1_800;
/// How long after the lock a slot can still be paid for.
pub const ORDER_SECS: i64 = 600;
/// How long after the lock the room's result can still be requested.
pub const REQUEST_SECS: i64 = 900;
/// How long a requested result is waited for.
pub const ASSIGNMENT_SECS: i64 = 300;
/// How long after its payment a slot's Card can still be handed over. The Vault opens a Pack only within two hours of
/// making it; this is fifteen minutes past that.
pub const SLOT_LIMIT_SECS: i64 = 8_100;
/// How long after its second payment a Battle's Cards can still be handed over.
pub const BATTLE_LIMIT_SECS: i64 = 11_700;
/// The part of that limit a Battle keeps for handing over: no value is taken in it.
pub const BATTLE_HANDOVER_SECS: i64 = 3_600;

/// The Card standard a slot held or handed over, numbered as the lending program numbers a Loan's.
pub use kasor::state::{STANDARD_COMPRESSED, STANDARD_CORE, STANDARD_LEGACY, STANDARD_PNFT};

/// The Card an instruction read at a slot's address, and its standard.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Card {
    pub key: Pubkey,
    pub standard: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, Debug, PartialEq, Eq)]
pub enum RoomState {
    /// One entry is in; the second seat is empty.
    Open,
    /// The first seat left or the wait for the second ended. Its entry went back.
    Closed,
    /// Both entries are in and the reserve is in the room's vault.
    Locked,
    /// Both Packs are paid and the result was requested. The room's Allocation says whether it is assigned.
    Requested,
    /// Ended before any Assignment, or before a Battle had both Packs paid: each seat is owed its entry.
    Unwound,
    /// Both Packs of a Battle are paid. Its values and the clock say who has won each slot.
    Battle,
}

/// How a room gives out its slots. A room from before Battles has a zero here.
#[derive(AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    /// By the one random result in the room's Allocation.
    Mystery,
    /// Both to the seat whose Pack gave the Card of the higher value.
    Battle,
}

#[derive(AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, Debug, PartialEq, Eq)]
pub enum SlotState {
    Unpaid,
    Paid,
    /// Its Card went to its assignee.
    Delivered,
    /// Its Pack's price is owed, or was paid, to its assignee, who may still pay it back for the Card.
    Compensated,
    /// Its assignee, compensated, signed the Card away.
    GivenUp,
    /// Its Card went to Kasor's Treasury.
    Released,
    /// Its Card is fixed to the slot for its assignee, whose own account refuses it (a pNFT or a Legacy NFT). It
    /// never pays cash.
    Held,
}

#[derive(AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Slot {
    pub state: SlotState,
    pub paid_at: i64,
    /// The last second its Card can be handed over; one second later it can only be compensated.
    pub limit: i64,
    pub memo_len: u8,
    pub memo: [u8; PACK_MEMO_MAX],
    pub standard: u8,
    /// The Card held, handed over or released, once there is one. In a Battle, the Card its value was signed for, from
    /// the moment the value is in; `standard` means nothing until that Card is held or has left.
    pub card: Pubkey,
}

impl Slot {
    const EMPTY: Self = Self {
        state: SlotState::Unpaid,
        paid_at: 0,
        limit: 0,
        memo_len: 0,
        memo: [0; PACK_MEMO_MAX],
        standard: 0,
        card: Pubkey::new_from_array([0; 32]),
    };

    fn kept_memo(&self) -> &[u8] {
        self.memo
            .get(..usize::from(self.memo_len))
            .unwrap_or_default()
    }

    /// The Pack's id at the Vault, `cc-<uuid>`. Empty until the slot is paid.
    pub fn pack_id(&self) -> &[u8] {
        self.kept_memo().get(..PACK_ID_LEN).unwrap_or_default()
    }

    /// What the memo says after the id: the machine's terms, the same for every Pack sold on them.
    fn pack_terms(&self) -> &[u8] {
        self.kept_memo().get(PACK_ID_LEN..).unwrap_or_default()
    }
}

/// What a room copies from the pool when it opens. No later change to the pool reaches it.
#[derive(AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Parties {
    /// Kasor's server: it signs both entries and each payment.
    pub server: Pubkey,
    pub usdc_mint: Pubkey,
    /// The key the Vault signs a pack message with.
    pub vault_signer: Pubkey,
    /// The Vault's USDC account a Pack is paid into.
    pub vault_treasury: Pubkey,
    /// The Vault's Core collection: a slot hands over a Core or compressed Card of this collection only. A pNFT or
    /// a Legacy NFT must be of the Vault's token collection, pinned in the lending program.
    pub collection: Pubkey,
    /// Kasor's wallet for the Cards of a room that was unwound.
    pub treasury: Pubkey,
}

#[account]
#[derive(InitSpace)]
pub struct Room {
    pub bump: u8,
    pub state: RoomState,
    pub rule_version: u16,
    pub room: [u8; 32],
    pub seats: [Seat; 2],
    pub packs: [Pack; 2],
    /// What each seat pays, in USDC base units.
    pub entry: u64,
    pub parties: Parties,
    pub opened_at: i64,
    pub join_cutoff: i64,
    pub locked_at: i64,
    pub order_cutoff: i64,
    pub request_cutoff: i64,
    /// What the room's vault is recorded to hold from the lock on: the reserve, less what has left it.
    pub reserve_left: u64,
    /// USDC the room owes each seat, paid by `pay_owed` one seat at a time.
    pub owed: [u64; 2],
    pub slots: [Slot; 2],
    pub mode: Mode,
    /// What the Vault signed for the Card each seat's Pack gave, in USDC base units. Zero is none. A Battle's alone.
    pub values: [u64; 2],
    pub reserved: [u8; 47],
}

/// What an unwind moves: each unpaid slot's unspent entry, which goes back to the pool.
#[derive(Debug, PartialEq, Eq)]
pub struct Unwound {
    pub unspent: [u64; 2],
}

fn add(a: u64, b: u64) -> Result<u64> {
    a.checked_add(b).ok_or_else(|| error!(RoomError::Overflow))
}

fn after(now: i64, secs: i64) -> Result<i64> {
    now.checked_add(secs)
        .ok_or_else(|| error!(RoomError::Overflow))
}

impl Room {
    #[allow(clippy::too_many_arguments)]
    pub fn open(
        bump: u8,
        room: [u8; 32],
        first: Seat,
        packs: [Pack; 2],
        entry: u64,
        largest_price: u64,
        parties: Parties,
        now: i64,
    ) -> Result<Self> {
        check_packs(&packs, entry)?;
        Self::waiting(
            Mode::Mystery,
            bump,
            room,
            first,
            packs,
            entry,
            largest_price,
            parties,
            now,
        )
    }

    /// A Battle is the same Pack twice, and each entry is its price.
    pub fn open_battle(
        bump: u8,
        room: [u8; 32],
        first: Seat,
        pack: Pack,
        largest_price: u64,
        parties: Parties,
        now: i64,
    ) -> Result<Self> {
        check_battle_pack(&pack)?;
        Self::waiting(
            Mode::Battle,
            bump,
            room,
            first,
            [pack; 2],
            pack.price,
            largest_price,
            parties,
            now,
        )
    }

    #[allow(clippy::too_many_arguments)]
    fn waiting(
        mode: Mode,
        bump: u8,
        room: [u8; 32],
        first: Seat,
        packs: [Pack; 2],
        entry: u64,
        largest_price: u64,
        parties: Parties,
        now: i64,
    ) -> Result<Self> {
        require!(
            packs.iter().all(|pack| pack.price <= largest_price),
            RoomError::PackPriceTooHigh
        );
        Ok(Self {
            bump,
            state: RoomState::Open,
            rule_version: RULE_VERSION,
            room,
            seats: [
                first,
                Seat {
                    player: Pubkey::default(),
                    mint: Pubkey::default(),
                },
            ],
            packs,
            entry,
            parties,
            opened_at: now,
            join_cutoff: after(now, JOIN_SECS)?,
            locked_at: 0,
            order_cutoff: 0,
            request_cutoff: 0,
            reserve_left: 0,
            owed: [0; 2],
            slots: [Slot::EMPTY; 2],
            mode,
            values: [0; 2],
            reserved: [0; 47],
        })
    }

    /// The sum of the two prices: what the pool sets aside at the lock.
    pub fn reserve(&self) -> Result<u64> {
        let [first, second] = &self.packs;
        add(first.price, second.price)
    }

    pub fn price(&self, index: u8) -> Result<u64> {
        self.packs
            .get(usize::from(index))
            .map(|pack| pack.price)
            .ok_or_else(|| error!(RoomError::NoSuchSlot))
    }

    pub fn slot(&self, index: u8) -> Result<&Slot> {
        self.slots
            .get(usize::from(index))
            .ok_or_else(|| error!(RoomError::NoSuchSlot))
    }

    /// The value recorded for the Card a slot's Pack gave. Zero is none.
    fn value(&self, index: u8) -> Result<u64> {
        self.values
            .get(usize::from(index))
            .copied()
            .ok_or_else(|| error!(RoomError::NoSuchSlot))
    }

    fn slot_mut(&mut self, index: u8) -> Result<&mut Slot> {
        self.slots
            .get_mut(usize::from(index))
            .ok_or_else(|| error!(RoomError::NoSuchSlot))
    }

    fn seat(&self, seat: u8) -> Result<&Seat> {
        self.seats
            .get(usize::from(seat))
            .ok_or_else(|| error!(RoomError::NoSuchSeat))
    }

    fn owe(&mut self, seat: u8, amount: u64) -> Result<()> {
        let owed = self
            .owed
            .get_mut(usize::from(seat))
            .ok_or_else(|| error!(RoomError::NoSuchSeat))?;
        *owed = add(*owed, amount)?;
        Ok(())
    }

    /// Takes `amount` out of what the vault is recorded to hold.
    fn release(&mut self, amount: u64) -> Result<()> {
        self.reserve_left = self
            .reserve_left
            .checked_sub(amount)
            .ok_or_else(|| error!(RoomError::ReserveSpent))?;
        Ok(())
    }

    /// The first seat leaves before anyone joined. Returns the entry to hand back.
    pub fn leave(&mut self, player: Pubkey) -> Result<u64> {
        require!(self.state == RoomState::Open, RoomError::RoomNotOpen);
        require_keys_eq!(player, self.seat(0)?.player, RoomError::NotThisSeat);
        self.state = RoomState::Closed;
        Ok(self.entry)
    }

    /// The wait for a second entry ended. Returns the entry to hand back to the first seat.
    pub fn expire(&mut self, now: i64) -> Result<u64> {
        require!(self.state == RoomState::Open, RoomError::RoomNotOpen);
        require!(now > self.join_cutoff, RoomError::CutoffNotReached);
        self.state = RoomState::Closed;
        Ok(self.entry)
    }

    /// The second entry: the room locks. Returns the reserve the pool must move into the room's vault.
    pub fn lock(&mut self, second: Seat, now: i64) -> Result<u64> {
        require!(self.mode == Mode::Mystery, RoomError::NotForABattle);
        self.fill(second, now)
    }

    /// `lock` for a Battle. Two instructions, so a Player signs for the kind of room they meant to enter.
    pub fn lock_battle(&mut self, second: Seat, now: i64) -> Result<u64> {
        require!(self.mode == Mode::Battle, RoomError::NotABattle);
        self.fill(second, now)
    }

    fn fill(&mut self, second: Seat, now: i64) -> Result<u64> {
        require!(self.state == RoomState::Open, RoomError::RoomNotOpen);
        require!(now <= self.join_cutoff, RoomError::PastCutoff);
        require_keys_neq!(
            second.player,
            self.seat(0)?.player,
            RoomError::SamePlayerTwice
        );
        let reserve = self.reserve()?;
        if let Some(seat) = self.seats.get_mut(1) {
            *seat = second;
        }
        self.state = RoomState::Locked;
        self.locked_at = now;
        self.order_cutoff = after(now, ORDER_SECS)?;
        self.request_cutoff = after(now, REQUEST_SECS)?;
        self.reserve_left = reserve;
        Ok(reserve)
    }

    /// A slot's Pack is paid for. Returns the price that leaves the slot for the Vault. A Battle starts with its second
    /// payment, which must be on the first one's terms; both slots' limit runs from there.
    pub fn pay(&mut self, index: u8, memo: &[u8], now: i64) -> Result<u64> {
        require!(self.state == RoomState::Locked, RoomError::RoomNotLocked);
        require!(now <= self.order_cutoff, RoomError::PastCutoff);
        let price = self.price(index)?;
        let mode = self.mode;
        let slot = self.slot_mut(index)?;
        require!(slot.state == SlotState::Unpaid, RoomError::SlotAlreadyPaid);
        let kept = slot
            .memo
            .get_mut(..memo.len())
            .ok_or_else(|| error!(RoomError::PackMalformed))?;
        kept.copy_from_slice(memo);
        slot.memo_len = u8::try_from(memo.len()).map_err(|_| error!(RoomError::PackMalformed))?;
        slot.state = SlotState::Paid;
        slot.paid_at = now;
        if mode == Mode::Mystery {
            slot.limit = after(now, SLOT_LIMIT_SECS)?;
        } else if self.slots.iter().all(|slot| slot.state == SlotState::Paid) {
            self.start_battle(now)?;
        }
        Ok(price)
    }

    fn start_battle(&mut self, now: i64) -> Result<()> {
        let [first, second] = &mut self.slots;
        require!(
            first.pack_terms() == second.pack_terms(),
            RoomError::PackTermsDiffer
        );
        first.limit = after(now, BATTLE_LIMIT_SECS)?;
        second.limit = first.limit;
        self.state = RoomState::Battle;
        Ok(())
    }

    /// The last second a Battle takes a value.
    fn value_cutoff(&self) -> Result<i64> {
        let [first, _] = &self.slots;
        first
            .limit
            .checked_sub(BATTLE_HANDOVER_SECS)
            .ok_or_else(|| error!(RoomError::Overflow))
    }

    /// Writes the value the Vault signed for the Card a slot's Pack gave, and that Card, once. Where the Card is does
    /// not matter. The slot stays paid and nothing moves.
    pub fn record_value(&mut self, index: u8, card: Pubkey, price: u64, now: i64) -> Result<()> {
        require!(self.state == RoomState::Battle, RoomError::RoomNotInBattle);
        require!(now <= self.value_cutoff()?, RoomError::PastValueCutoff);
        require!(self.value(index)? == 0, RoomError::ValueAlreadyWritten);
        require!(price > 0, RoomError::NoValue);
        self.slot_mut(index)?.card = card;
        if let Some(value) = self.values.get_mut(usize::from(index)) {
            *value = price;
        }
        Ok(())
    }

    /// Both Packs are paid: the one result is requested. Returns the Roster the room's Allocation freezes.
    pub fn request(&mut self, now: i64) -> Result<Terms> {
        require!(self.mode == Mode::Mystery, RoomError::NotForABattle);
        require!(self.state == RoomState::Locked, RoomError::RoomNotLocked);
        require!(
            self.slots.iter().all(|slot| slot.state == SlotState::Paid),
            RoomError::PacksNotPaid
        );
        require!(now <= self.request_cutoff, RoomError::PastCutoff);
        self.state = RoomState::Requested;
        Ok(Terms {
            kind: KIND_FUNDED,
            rule_version: self.rule_version,
            room: self.room,
            seats: self.seats,
            packs: self.packs,
            entry: self.entry,
            cutoff: after(now, ASSIGNMENT_SECS)?,
        })
    }

    fn unwind(&mut self) -> Result<Unwound> {
        let mut unspent = [0; 2];
        for ((slot, pack), left) in self.slots.iter().zip(&self.packs).zip(&mut unspent) {
            if slot.state == SlotState::Unpaid {
                *left = pack.price;
            }
        }
        self.state = RoomState::Unwound;
        self.owed = [self.entry; 2];
        Ok(Unwound { unspent })
    }

    /// A locked room whose result was never requested: a Pack went unpaid past the order cutoff, or nobody requested the
    /// result by its own cutoff.
    pub fn unwind_locked(&mut self, now: i64) -> Result<Unwound> {
        require!(self.state == RoomState::Locked, RoomError::RoomNotLocked);
        let unpaid = self
            .slots
            .iter()
            .any(|slot| slot.state == SlotState::Unpaid);
        require!(
            now > self.request_cutoff || (unpaid && now > self.order_cutoff),
            RoomError::CutoffNotReached
        );
        self.unwind()
    }

    /// A room whose request got no result by the Allocation's Cutoff. The Allocation refuses a result after that second,
    /// so this and an Assignment are never both possible.
    pub fn unwind_unassigned(&mut self, allocation: &Allocation, now: i64) -> Result<Unwound> {
        require!(
            self.state == RoomState::Requested,
            RoomError::RoomNotRequested
        );
        require!(allocation.terms.room == self.room, RoomError::WrongRoom);
        require!(
            allocation.state != State::Assigned,
            RoomError::AlreadyAssigned
        );
        require!(now > allocation.terms.cutoff, RoomError::CutoffNotReached);
        self.unwind()
    }

    /// The seat that has a slot's Card or price coming, worked out each time and never stored: the one its Pack was
    /// assigned to, or a Battle's winner of it. Refused while that is still open.
    pub fn assignee(
        &self,
        index: u8,
        allocation: Option<&Allocation>,
        now: i64,
    ) -> Result<(u8, Pubkey)> {
        require!(index < 2, RoomError::NoSuchSlot);
        let seat = match self.mode {
            Mode::Mystery => self.assigned_seat(index, allocation)?,
            Mode::Battle => self.winning_seat(index, now)?,
        };
        Ok((seat, self.seat(seat)?.player))
    }

    fn assigned_seat(&self, index: u8, allocation: Option<&Allocation>) -> Result<u8> {
        let allocation = allocation.ok_or_else(|| error!(RoomError::NotAssigned))?;
        require!(
            self.state == RoomState::Requested,
            RoomError::RoomNotRequested
        );
        require!(allocation.terms.room == self.room, RoomError::WrongRoom);
        require!(allocation.state == State::Assigned, RoomError::NotAssigned);
        Ok(crate::pack_of_seat(allocation.bit, index))
    }

    /// With both values in, the higher takes both slots and equal values leave each seat its own. With one missing
    /// nothing is decided until no more can come; then there is no Battle and each seat has its own.
    fn winning_seat(&self, index: u8, now: i64) -> Result<u8> {
        require!(self.state == RoomState::Battle, RoomError::RoomNotInBattle);
        let [first, second] = self.values;
        if first == 0 || second == 0 {
            require!(now > self.value_cutoff()?, RoomError::NotDecided);
            return Ok(index);
        }
        Ok(match first.cmp(&second) {
            Ordering::Greater => 0,
            Ordering::Less => 1,
            Ordering::Equal => index,
        })
    }

    /// A slot with a value hands over the Card that value was signed for and no other.
    fn require_valued_card(&self, index: u8, card: Pubkey) -> Result<()> {
        require!(
            self.value(index)? == 0 || self.slot(index)?.card == card,
            RoomError::NotTheValuedCard
        );
        Ok(())
    }

    /// A paid slot's Card goes to its assignee, by the server or the assignee, up to the slot's limit. Anyone may send a
    /// Card that has a value, because the value already names it. Returns the assignee and the slot's part of the
    /// reserve, which goes back to the pool.
    pub fn deliver(
        &mut self,
        index: u8,
        card: Card,
        caller: Pubkey,
        allocation: Option<&Allocation>,
        now: i64,
    ) -> Result<(Pubkey, u64)> {
        let assignee = self.fix_card(index, card, caller, allocation, now, SlotState::Delivered)?;
        let price = self.price(index)?;
        self.release(price)?;
        Ok((assignee, price))
    }

    /// A paid slot's Card is fixed to the slot for its assignee without moving, by the server or the assignee, up to
    /// the slot's limit: for a Card the assignee's own account refuses. Returns the slot's part of the reserve, which
    /// goes back to the pool, so a held slot never pays cash.
    pub fn hold(
        &mut self,
        index: u8,
        card: Card,
        caller: Pubkey,
        allocation: Option<&Allocation>,
        now: i64,
    ) -> Result<u64> {
        self.fix_card(index, card, caller, allocation, now, SlotState::Held)?;
        let price = self.price(index)?;
        self.release(price)?;
        Ok(price)
    }

    fn fix_card(
        &mut self,
        index: u8,
        card: Card,
        caller: Pubkey,
        allocation: Option<&Allocation>,
        now: i64,
        to: SlotState,
    ) -> Result<Pubkey> {
        let (_, assignee) = self.assignee(index, allocation, now)?;
        let named_by_value = to == SlotState::Delivered && self.value(index)? > 0;
        require!(
            named_by_value || caller == assignee || caller == self.parties.server,
            RoomError::NotServerOrAssignee
        );
        self.require_valued_card(index, card.key)?;
        let slot = self.slot_mut(index)?;
        require!(slot.state == SlotState::Paid, RoomError::SlotNotPaid);
        require!(now <= slot.limit, RoomError::PastLimit);
        slot.state = to;
        slot.standard = card.standard;
        slot.card = card.key;
        Ok(assignee)
    }

    /// A held slot's Card goes to its assignee, sent by anyone, or to another wallet the assignee names by signing.
    /// It is the Card that was held and no other.
    pub fn send_held(
        &mut self,
        index: u8,
        card: Card,
        caller: Pubkey,
        recipient: Pubkey,
        allocation: Option<&Allocation>,
        now: i64,
    ) -> Result<()> {
        let (_, assignee) = self.assignee(index, allocation, now)?;
        require!(
            recipient == assignee || caller == assignee,
            RoomError::WrongRecipient
        );
        let slot = self.slot_mut(index)?;
        require!(slot.state == SlotState::Held, RoomError::SlotNotHeld);
        require!(
            card.key == slot.card && card.standard == slot.standard,
            RoomError::NotTheHeldCard
        );
        slot.state = SlotState::Delivered;
        Ok(())
    }

    /// Past its limit a paid slot can only be compensated: its Pack's price is owed to its assignee.
    pub fn compensate(
        &mut self,
        index: u8,
        allocation: Option<&Allocation>,
        now: i64,
    ) -> Result<()> {
        let (seat, _) = self.assignee(index, allocation, now)?;
        let price = self.price(index)?;
        let slot = self.slot_mut(index)?;
        require!(slot.state == SlotState::Paid, RoomError::SlotNotPaid);
        require!(now > slot.limit, RoomError::LimitNotReached);
        slot.state = SlotState::Compensated;
        self.owe(seat, price)
    }

    /// A compensated assignee pays the price back for the Card, at any time. Returns the price they pay the pool.
    /// What the room still owes them is untouched: it is paid by `pay_owed` as before.
    pub fn swap_back(
        &mut self,
        index: u8,
        card: Card,
        caller: Pubkey,
        allocation: Option<&Allocation>,
        now: i64,
    ) -> Result<u64> {
        let (_, assignee) = self.assignee(index, allocation, now)?;
        require_keys_eq!(caller, assignee, RoomError::NotThisSeat);
        self.require_valued_card(index, card.key)?;
        let price = self.price(index)?;
        let slot = self.slot_mut(index)?;
        require!(
            slot.state == SlotState::Compensated,
            RoomError::SlotNotCompensated
        );
        slot.state = SlotState::Delivered;
        slot.standard = card.standard;
        slot.card = card.key;
        Ok(price)
    }

    /// A compensated assignee signs the slot's Card away.
    pub fn give_up(
        &mut self,
        index: u8,
        caller: Pubkey,
        allocation: Option<&Allocation>,
        now: i64,
    ) -> Result<()> {
        let (_, assignee) = self.assignee(index, allocation, now)?;
        require_keys_eq!(caller, assignee, RoomError::NotThisSeat);
        let slot = self.slot_mut(index)?;
        require!(
            slot.state == SlotState::Compensated,
            RoomError::SlotNotCompensated
        );
        slot.state = SlotState::GivenUp;
        Ok(())
    }

    /// A Card nobody is assigned goes to Kasor's Treasury: a paid Pack of an unwound room, or one signed away. Only
    /// Kasor's server names it, so a stranger's Card sent to the slot cannot be released in place of the pull.
    pub fn release_card(&mut self, index: u8, card: Card, caller: Pubkey) -> Result<Pubkey> {
        require_keys_eq!(caller, self.parties.server, RoomError::NotTheServer);
        self.require_valued_card(index, card.key)?;
        let unwound = self.state == RoomState::Unwound;
        let treasury = self.parties.treasury;
        let slot = self.slot_mut(index)?;
        require!(
            slot.state == SlotState::GivenUp || (unwound && slot.state == SlotState::Paid),
            RoomError::CardNotKasors
        );
        slot.state = SlotState::Released;
        slot.standard = card.standard;
        slot.card = card.key;
        Ok(treasury)
    }

    /// Pays a seat what the room owes it, once. Returns the Player and the amount that leaves the vault.
    pub fn pay_owed(&mut self, seat: u8) -> Result<(Pubkey, u64)> {
        let player = self.seat(seat)?.player;
        let owed = self
            .owed
            .get_mut(usize::from(seat))
            .ok_or_else(|| error!(RoomError::NoSuchSeat))?;
        let amount = *owed;
        require!(amount > 0, RoomError::NothingOwed);
        *owed = 0;
        self.release(amount)?;
        Ok((player, amount))
    }

    /// Whether what sits in a slot's USDC account is nobody's entry: after its payment, or once the room is over.
    pub fn slot_is_spent(&self, index: u8) -> Result<()> {
        let live = matches!(self.state, RoomState::Open | RoomState::Locked);
        let unpaid = self.slot(index)?.state == SlotState::Unpaid;
        require!(!(live && unpaid), RoomError::SlotHoldsAnEntry);
        Ok(())
    }

    /// What the room's vault must keep: the first entry while open, the recorded reserve from the lock on.
    pub fn vault_keeps(&self) -> u64 {
        match self.state {
            RoomState::Open => self.entry,
            RoomState::Closed => 0,
            RoomState::Locked | RoomState::Requested | RoomState::Unwound | RoomState::Battle => {
                self.reserve_left
            }
        }
    }
}
