//! A Battle's value: the Vault's signed price for the Card a slot's Pack gave (ADR 0030). The price names its Pack, so
//! it counts wherever the Card is, and nobody can bring the price of a Card from another Pack.
use anchor_lang::{
    prelude::*,
    solana_program::sysvar::instructions::{
        self as instructions_sysvar, load_instruction_at_checked,
    },
};
use kasor::quote::{parse_ed25519_data, policy_signer, quote_digest, QuoteArgs, ED25519_PROGRAM};

use crate::{
    room::{Room, ROOM_SEED},
    RoomError,
};

/// The Vault's buyback program and its policy, which names the key that signs prices.
pub const BUYBACK_PROGRAM: Pubkey = pubkey!("CcBuyM7sDhedBGLZxivBvgZVdqzrQAG66KYHgnTTEpLF");
pub const BUYBACK_POLICY: Pubkey = pubkey!("6UjEiB4XzrFmxxfzchy95Vygaeo11uvstBYJTqDTbHjq");
/// What a price's memo says after its Pack's id.
const PRICE_MEMO: &str = ":buyback";

#[derive(Accounts)]
pub struct RecordValue<'info> {
    #[account(mut, seeds = [ROOM_SEED, room.room.as_ref()], bump = room.bump)]
    pub room: Box<Account<'info, Room>>,
    /// CHECK: the Vault's buyback policy, by address; its owner and layout are read by `policy_signer`.
    #[account(address = BUYBACK_POLICY @ RoomError::NotTheVaultsPolicy)]
    pub policy: UncheckedAccount<'info>,
    /// CHECK: the instructions sysvar, by address.
    #[account(address = instructions_sysvar::ID @ RoomError::WrongProgram)]
    pub instructions: UncheckedAccount<'info>,
}

/// The price as the Vault signed it, without its memo: the program writes that itself, from the slot's own Pack.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub struct SignedPrice {
    pub card: Pubkey,
    /// The wallet that held the Card when the Vault signed.
    pub holder: Pubkey,
    pub destination: Pubkey,
    pub price: u64,
    /// Part of what is signed, and not compared with the clock: nobody is asked to pay this price.
    pub expires_at: i64,
    pub quote_id: u64,
}

pub(crate) fn record_value(
    ctx: Context<RecordValue>,
    index: u8,
    signed: SignedPrice,
    ed25519_index: u16,
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let a = ctx.accounts;
    a.room.record_value(index, signed.card, signed.price, now)?;
    let pack = std::str::from_utf8(a.room.slot(index)?.pack_id())
        .map_err(|_| error!(RoomError::PackMalformed))?;
    let digest = quote_digest(
        &BUYBACK_PROGRAM,
        &signed.holder,
        &signed.card,
        &a.room.parties.usdc_mint,
        &QuoteArgs {
            price: signed.price,
            expires_at: signed.expires_at,
            quote_id: signed.quote_id,
            destination_owner: signed.destination,
            memo: format!("{pack}{PRICE_MEMO}"),
        },
    );
    let unsigned = || error!(RoomError::PriceNotSignedByVault);
    let vault = policy_signer(&a.policy, &BUYBACK_PROGRAM)
        .map_err(|_| error!(RoomError::NotTheVaultsPolicy))?;
    let proof = load_instruction_at_checked(usize::from(ed25519_index), &a.instructions)
        .map_err(|_| unsigned())?;
    require_keys_eq!(
        proof.program_id,
        ED25519_PROGRAM,
        RoomError::PriceNotSignedByVault
    );
    let proven = parse_ed25519_data(&proof.data).map_err(|_| unsigned())?;
    require!(
        proven.public_key == vault && proven.message == digest,
        RoomError::PriceNotSignedByVault
    );
    emit!(ValueRecorded {
        room: a.room.room,
        index,
        card: signed.card,
        price: signed.price
    });
    Ok(())
}

#[event]
pub struct ValueRecorded {
    pub room: [u8; 32],
    pub index: u8,
    pub card: Pubkey,
    pub price: u64,
}
