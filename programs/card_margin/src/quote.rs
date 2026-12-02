//! Collector Crypt's signed Quote: the message it signs and the Ed25519 instruction that carries the signature.
use crate::errors::{check, check_keys_eq, fail, CardMarginError};
use anchor_lang::prelude::*;
use anchor_lang::solana_program::hash::hashv;

pub const MEMO_MAX_LEN: usize = 256;
/// The longest Quote memo `settle_pnft` accepts. Collector Crypt's buyback memos are `<prefix>-<uuid>:buyback`, 47 to 53 bytes
/// on the chain data read; 100 is the most that still fits the 1,232-byte packet with a separate payer and our lookup table.
pub const PNFT_SETTLE_MEMO_MAX_LEN: usize = 100;
pub const POLICY_LEN: usize = 1_932;
pub const POLICY_DISCRIMINATOR: [u8; 8] = [0xde, 0x87, 0x07, 0xa3, 0xeb, 0xb1, 0x21, 0x44];
pub const POLICY_SIGNER_OFFSET: usize = 72;
/// Where `cc_buyback`'s policy keeps the account that receives the rent of a closed token account.
pub const POLICY_RENT_DESTINATION_OFFSET: usize = 1_676;
pub const ED25519_PROGRAM: Pubkey = pubkey!("Ed25519SigVerify111111111111111111111111111");

const MESSAGE_PREFIX: &[u8] = b"cc-buyback-quote-v2";
const MESSAGE_LEN: usize = 32;
const SIGNATURE_LEN: usize = 64;
const PUBLIC_KEY_LEN: usize = 32;
const OFFSETS_START: usize = 2;
const OFFSETS_LEN: usize = 14;
/// The index an Ed25519 instruction uses for "this instruction".
const THIS_INSTRUCTION: u16 = u16::MAX;

/// The fields of a Quote that the Player passes to `draw`; the rest are known to the program.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, PartialEq, Eq, Debug)]
pub struct QuoteArgs {
    pub price: u64,
    pub expires_at: i64,
    pub quote_id: u64,
    pub destination_owner: Pubkey,
    pub memo: String,
}

/// The 32 bytes Collector Crypt signs: SHA-256 of the prefix, `cc_buyback`, the seller, the Card, the
/// destination, the payment mint, then price, expiry and Quote id little-endian and the memo.
pub fn quote_digest(
    cc_program: &Pubkey,
    seller: &Pubkey,
    asset: &Pubkey,
    payment_mint: &Pubkey,
    quote: &QuoteArgs,
) -> [u8; 32] {
    hashv(&[
        MESSAGE_PREFIX,
        cc_program.as_ref(),
        seller.as_ref(),
        asset.as_ref(),
        quote.destination_owner.as_ref(),
        payment_mint.as_ref(),
        &quote.price.to_le_bytes(),
        &quote.expires_at.to_le_bytes(),
        &quote.quote_id.to_le_bytes(),
        quote.memo.as_bytes(),
    ])
    .to_bytes()
}

pub struct Ed25519Fields {
    pub public_key: [u8; PUBLIC_KEY_LEN],
    pub message: [u8; MESSAGE_LEN],
}

/// Reads the public key and message out of the data of an Ed25519 verification instruction, and
/// requires that the instruction verified exactly one signature, that signature, key and message all
/// live in the instruction itself, and that the message is 32 bytes. The precompile already verified
/// the signature; this fixes which bytes it verified.
pub fn parse_ed25519_data(data: &[u8]) -> Result<Ed25519Fields> {
    parse_ed25519_data_checked(data).map_err(Into::into)
}

fn parse_ed25519_data_checked(data: &[u8]) -> std::result::Result<Ed25519Fields, CardMarginError> {
    let (public_key, message) = ed25519_signed_checked(data, Some(MESSAGE_LEN))?;
    Ok(Ed25519Fields {
        public_key,
        message: message
            .try_into()
            .map_err(|_| CardMarginError::Ed25519OutOfBounds)?,
    })
}

/// The public key and the message, of any length, that an Ed25519 verification instruction verified: exactly one
/// signature, with its signature, key and message all inside the instruction itself.
pub fn ed25519_signed(data: &[u8]) -> Result<([u8; PUBLIC_KEY_LEN], &[u8])> {
    ed25519_signed_checked(data, None).map_err(Into::into)
}

/// `expected_len`, when given, is checked before anything is read past the offsets.
fn ed25519_signed_checked(
    data: &[u8],
    expected_len: Option<usize>,
) -> std::result::Result<([u8; PUBLIC_KEY_LEN], &[u8]), CardMarginError> {
    if data.len() < OFFSETS_START + OFFSETS_LEN {
        return Err(CardMarginError::Ed25519OutOfBounds);
    }
    if data.first() != Some(&1) {
        return Err(CardMarginError::Ed25519WrongSignatureCount);
    }
    let field = |i: usize| -> std::result::Result<u16, CardMarginError> {
        let offset = i
            .checked_mul(2)
            .and_then(|n| OFFSETS_START.checked_add(n))
            .ok_or(CardMarginError::Ed25519OutOfBounds)?;
        let end = offset
            .checked_add(2)
            .ok_or(CardMarginError::Ed25519OutOfBounds)?;
        let bytes: [u8; 2] = data
            .get(offset..end)
            .and_then(|slice| slice.try_into().ok())
            .ok_or(CardMarginError::Ed25519OutOfBounds)?;
        Ok(u16::from_le_bytes(bytes))
    };
    let (signature_offset, signature_ix) = (field(0)?, field(1)?);
    let (public_key_offset, public_key_ix) = (field(2)?, field(3)?);
    let (message_offset, message_size, message_ix) = (field(4)?, field(5)?, field(6)?);
    if [signature_ix, public_key_ix, message_ix] != [THIS_INSTRUCTION; 3] {
        return Err(CardMarginError::Ed25519ReferencesAnotherInstruction);
    }
    if expected_len.is_some_and(|len| len != message_size as usize) {
        return Err(CardMarginError::Ed25519WrongMessageSize);
    }
    let slice = |offset: u16, len: usize| {
        let start = offset as usize;
        let end = start
            .checked_add(len)
            .ok_or(CardMarginError::Ed25519OutOfBounds)?;
        data.get(start..end)
            .ok_or(CardMarginError::Ed25519OutOfBounds)
    };
    slice(signature_offset, SIGNATURE_LEN)?;
    let public_key = slice(public_key_offset, PUBLIC_KEY_LEN)?
        .try_into()
        .map_err(|_| CardMarginError::Ed25519OutOfBounds)?;
    Ok((public_key, slice(message_offset, message_size as usize)?))
}

/// The quote signer's key in a `cc_buyback` policy account, after checking the account's owner, length and discriminator.
pub fn policy_signer(policy: &AccountInfo, cc_program: &Pubkey) -> Result<[u8; PUBLIC_KEY_LEN]> {
    check_keys_eq!(
        *policy.owner,
        *cc_program,
        CardMarginError::PolicyNotOwnedByCcBuyback
    );
    let data = policy.try_borrow_data()?;
    check!(data.len() == POLICY_LEN, CardMarginError::PolicyWrongLength);
    check!(
        data.get(..8) == Some(POLICY_DISCRIMINATOR.as_slice()),
        CardMarginError::PolicyWrongDiscriminator
    );
    data.get(POLICY_SIGNER_OFFSET..POLICY_SIGNER_OFFSET + PUBLIC_KEY_LEN)
        .and_then(|slice| slice.try_into().ok())
        .ok_or_else(|| fail(CardMarginError::PolicyWrongLength))
}

/// The rent destination in a `cc_buyback` policy account, after the same checks of owner, length and discriminator.
pub fn policy_rent_destination(policy: &AccountInfo, cc_program: &Pubkey) -> Result<Pubkey> {
    check_keys_eq!(
        *policy.owner,
        *cc_program,
        CardMarginError::PolicyNotOwnedByCcBuyback
    );
    let data = policy.try_borrow_data()?;
    check!(data.len() == POLICY_LEN, CardMarginError::PolicyWrongLength);
    check!(
        data.get(..8) == Some(POLICY_DISCRIMINATOR.as_slice()),
        CardMarginError::PolicyWrongDiscriminator
    );
    let bytes: [u8; PUBLIC_KEY_LEN] = data
        .get(POLICY_RENT_DESTINATION_OFFSET..POLICY_RENT_DESTINATION_OFFSET + PUBLIC_KEY_LEN)
        .and_then(|slice| slice.try_into().ok())
        .ok_or(CardMarginError::PolicyWrongLength)?;
    Ok(Pubkey::new_from_array(bytes))
}

#[cfg(kani)]
mod kani_proofs {
    use super::*;

    #[kani::proof]
    fn proof_parse_ed25519_data_no_panic() {
        let buf: [u8; 160] = kani::any();
        let len: usize = kani::any();
        kani::assume(len <= buf.len());
        let slice = &buf[..len];
        if parse_ed25519_data_checked(slice).is_ok() {
            assert!(len >= OFFSETS_START + OFFSETS_LEN);
            assert_eq!(slice[0], 1);
        }
    }
}
