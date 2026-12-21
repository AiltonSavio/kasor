//! The request MagicBlock's VRF program takes and the signer it answers with, in its wire format (its SDK 0.18).
use anchor_lang::{
    prelude::*,
    solana_program::instruction::{AccountMeta, Instruction},
};

pub const VRF_PROGRAM: Pubkey = pubkey!("Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz");
/// The base-layer queue, the same address on devnet and mainnet.
pub const QUEUE: Pubkey = pubkey!("Cuj97ggrhhidhbu39TijNVqE74xvKJ69gDervRUXAxGh");
pub const IDENTITY_SEED: &[u8] = b"identity";
/// This program's address under `IDENTITY_SEED`: it signs each request.
pub const PROGRAM_IDENTITY: Pubkey = pubkey!("HGZLBfevrPTD8wo4VAk5svqWaToUpqXkTGkkir6tdQME");
pub const PROGRAM_IDENTITY_BUMP: u8 = 255;
/// The VRF program's address under `IDENTITY_SEED` and this program's id: only the VRF program can sign as it, so its
/// signature on a callback proves the result came through the VRF program for this program.
pub const VRF_IDENTITY: Pubkey = pubkey!("2JkfdFpBS79XPvvdrXQ6kqQp8dbzyxhh8DfM5owZtJa5");
/// A request answered through the caller's own identity, at regular priority.
const REQUEST: [u8; 8] = [10, 0, 0, 0, 0, 0, 0, 0];

#[derive(AnchorSerialize)]
struct CallbackAccount {
    pubkey: Pubkey,
    is_signer: bool,
    is_writable: bool,
}

#[derive(AnchorSerialize)]
struct Request {
    caller_seed: [u8; 32],
    callback_program: Pubkey,
    callback_discriminator: Vec<u8>,
    callback_accounts: Vec<CallbackAccount>,
    callback_args: Vec<u8>,
}

/// One request whose answer calls `callback_discriminator` on this program with `writable` and `callback_args`.
pub fn request(
    payer: Pubkey,
    caller_seed: [u8; 32],
    callback_discriminator: &[u8],
    writable: Pubkey,
    callback_args: Vec<u8>,
) -> Result<Instruction> {
    let mut data = REQUEST.to_vec();
    Request {
        caller_seed,
        callback_program: crate::ID,
        callback_discriminator: callback_discriminator.to_vec(),
        callback_accounts: vec![CallbackAccount {
            pubkey: writable,
            is_signer: false,
            is_writable: true,
        }],
        callback_args,
    }
    .serialize(&mut data)?;
    Ok(Instruction {
        program_id: VRF_PROGRAM,
        accounts: vec![
            AccountMeta::new(payer, true),
            AccountMeta::new_readonly(PROGRAM_IDENTITY, true),
            AccountMeta::new(QUEUE, false),
            AccountMeta::new_readonly(anchor_lang::system_program::ID, false),
            AccountMeta::new_readonly(anchor_lang::solana_program::sysvar::slot_hashes::ID, false),
        ],
        data,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_identities_are_the_addresses_the_vrf_program_derives() {
        assert_eq!(
            Pubkey::find_program_address(&[IDENTITY_SEED], &crate::ID),
            (PROGRAM_IDENTITY, PROGRAM_IDENTITY_BUMP)
        );
        assert_eq!(
            Pubkey::find_program_address(&[IDENTITY_SEED, crate::ID.as_ref()], &VRF_PROGRAM).0,
            VRF_IDENTITY
        );
    }
}
