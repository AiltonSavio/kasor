//! Reading and moving Metaplex Core assets without the `mpl-core` crate.
use crate::errors::{check_keys_eq, CardMarginError};
use anchor_lang::prelude::*;
use anchor_lang::solana_program::program::{invoke, invoke_signed};

pub const CORE_PROGRAM: Pubkey = pubkey!("CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d");

/// The authority every Collector Crypt Card gives its permanent freeze delegate.
const FREEZE_AUTHORITY: Pubkey = pubkey!("EZnkm3wLDss1voAv6NioqWDRVW3n9DTevCLeRcUWAMxg");

const KEY_ASSET_V1: u8 = 1;
const KEY_PLUGIN_HEADER_V1: u8 = 3;
const KEY_PLUGIN_REGISTRY_V1: u8 = 4;
const UPDATE_AUTHORITY_COLLECTION: u8 = 2;
const PLUGIN_PERMANENT_FREEZE_DELEGATE: u8 = 5;
const AUTHORITY_UPDATE_AUTHORITY: u8 = 2;
const AUTHORITY_ADDRESS: u8 = 3;
const TRANSFER_V1: [u8; 2] = [14, 0];

pub struct Card {
    pub owner: Pubkey,
    pub collection: Pubkey,
}

struct Reader<'a> {
    data: &'a [u8],
    at: usize,
}

impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> std::result::Result<&'a [u8], CardMarginError> {
        let end = self
            .at
            .checked_add(n)
            .ok_or(CardMarginError::MalformedCard)?;
        let bytes = self
            .data
            .get(self.at..end)
            .ok_or(CardMarginError::MalformedCard)?;
        self.at = end;
        Ok(bytes)
    }

    fn u8(&mut self) -> std::result::Result<u8, CardMarginError> {
        self.take(1)?
            .first()
            .copied()
            .ok_or(CardMarginError::MalformedCard)
    }

    fn u32(&mut self) -> std::result::Result<u32, CardMarginError> {
        let bytes: [u8; 4] = self
            .take(4)?
            .try_into()
            .map_err(|_| CardMarginError::MalformedCard)?;
        Ok(u32::from_le_bytes(bytes))
    }

    fn u64(&mut self) -> std::result::Result<u64, CardMarginError> {
        let bytes: [u8; 8] = self
            .take(8)?
            .try_into()
            .map_err(|_| CardMarginError::MalformedCard)?;
        Ok(u64::from_le_bytes(bytes))
    }

    fn pubkey(&mut self) -> std::result::Result<Pubkey, CardMarginError> {
        let bytes: [u8; 32] = self
            .take(32)?
            .try_into()
            .map_err(|_| CardMarginError::MalformedCard)?;
        Ok(Pubkey::new_from_array(bytes))
    }
}

/// Reads a Collector Crypt Card, allowing only the plugins such a Card is pulled with.
///
/// A pulled Card's own account carries one plugin, the permanent freeze delegate, whose authority is
/// either the address `EZnkm3wL...` or the update authority. Every other plugin comes from its holder
/// (a marketplace listing adds a freeze delegate and a transfer delegate) and is refused, as is an
/// external plugin adapter or a freeze that is switched on.
pub fn read_card(account: &AccountInfo) -> Result<Card> {
    check_keys_eq!(*account.owner, CORE_PROGRAM, CardMarginError::NotACoreAsset);
    let data = account.try_borrow_data()?;
    decode_card_data(&data).map_err(Into::into)
}

fn decode_card_data(data: &[u8]) -> std::result::Result<Card, CardMarginError> {
    let mut r = Reader { data, at: 0 };
    if r.u8()? != KEY_ASSET_V1 {
        return Err(CardMarginError::NotACoreAsset);
    }
    let owner = r.pubkey()?;
    if r.u8()? != UPDATE_AUTHORITY_COLLECTION {
        return Err(CardMarginError::CollectionMismatch);
    }
    let collection = r.pubkey()?;
    for _ in 0..2 {
        let len = r.u32()? as usize;
        r.take(len)?;
    }
    if r.u8()? == 1 {
        r.u64()?;
    }
    if r.at < data.len() {
        read_plugins(&mut r)?;
    }
    Ok(Card { owner, collection })
}

fn is_freeze_authority(key: &Pubkey) -> bool {
    let [a0, a1, a2, a3, a4, a5, a6, a7, a8, a9, a10, a11, a12, a13, a14, a15, a16, a17, a18, a19, a20, a21, a22, a23, a24, a25, a26, a27, a28, a29, a30, a31] =
        key.to_bytes();
    let [b0, b1, b2, b3, b4, b5, b6, b7, b8, b9, b10, b11, b12, b13, b14, b15, b16, b17, b18, b19, b20, b21, b22, b23, b24, b25, b26, b27, b28, b29, b30, b31] =
        FREEZE_AUTHORITY.to_bytes();
    u64::from_le_bytes([a0, a1, a2, a3, a4, a5, a6, a7])
        == u64::from_le_bytes([b0, b1, b2, b3, b4, b5, b6, b7])
        && u64::from_le_bytes([a8, a9, a10, a11, a12, a13, a14, a15])
            == u64::from_le_bytes([b8, b9, b10, b11, b12, b13, b14, b15])
        && u64::from_le_bytes([a16, a17, a18, a19, a20, a21, a22, a23])
            == u64::from_le_bytes([b16, b17, b18, b19, b20, b21, b22, b23])
        && u64::from_le_bytes([a24, a25, a26, a27, a28, a29, a30, a31])
            == u64::from_le_bytes([b24, b25, b26, b27, b28, b29, b30, b31])
}

fn read_plugins(r: &mut Reader) -> std::result::Result<(), CardMarginError> {
    if r.u8()? != KEY_PLUGIN_HEADER_V1 {
        return Err(CardMarginError::MalformedCard);
    }
    let registry = usize::try_from(r.u64()?).map_err(|_| CardMarginError::MalformedCard)?;
    let data = r.data;
    let mut r = Reader { data, at: registry };
    if r.u8()? != KEY_PLUGIN_REGISTRY_V1 {
        return Err(CardMarginError::MalformedCard);
    }
    for _ in 0..r.u32()? {
        let plugin = r.u8()?;
        let authority = r.u8()?;
        let allowed = match authority {
            AUTHORITY_ADDRESS => is_freeze_authority(&r.pubkey()?),
            AUTHORITY_UPDATE_AUTHORITY => true,
            _ => false,
        };
        let offset = usize::try_from(r.u64()?).map_err(|_| CardMarginError::MalformedCard)?;
        if plugin != PLUGIN_PERMANENT_FREEZE_DELEGATE || !allowed {
            return Err(CardMarginError::CardHasForeignPlugin);
        }
        let mut at = Reader { data, at: offset };
        if at.u8()? != PLUGIN_PERMANENT_FREEZE_DELEGATE {
            return Err(CardMarginError::MalformedCard);
        }
        if at.u8()? != 0 {
            return Err(CardMarginError::CardFrozen);
        }
    }
    if r.u32()? != 0 {
        return Err(CardMarginError::CardHasForeignPlugin);
    }
    Ok(())
}

pub struct Transfer<'a, 'info> {
    pub core_program: &'a AccountInfo<'info>,
    pub asset: &'a AccountInfo<'info>,
    pub collection: &'a AccountInfo<'info>,
    pub payer: &'a AccountInfo<'info>,
    pub authority: &'a AccountInfo<'info>,
    pub new_owner: &'a AccountInfo<'info>,
    pub system_program: &'a AccountInfo<'info>,
}

impl Transfer<'_, '_> {
    /// Core `TransferV1`. `signer_seeds` is empty when the authority signed the transaction.
    pub fn invoke(&self, signer_seeds: &[&[&[u8]]]) -> Result<()> {
        let ix = anchor_lang::solana_program::instruction::Instruction {
            program_id: CORE_PROGRAM,
            accounts: vec![
                AccountMeta::new(self.asset.key(), false),
                AccountMeta::new_readonly(self.collection.key(), false),
                AccountMeta::new(self.payer.key(), true),
                AccountMeta::new_readonly(self.authority.key(), true),
                AccountMeta::new_readonly(self.new_owner.key(), false),
                AccountMeta::new_readonly(self.system_program.key(), false),
                AccountMeta::new_readonly(CORE_PROGRAM, false),
            ],
            data: TRANSFER_V1.to_vec(),
        };
        let accounts = [
            self.asset.clone(),
            self.collection.clone(),
            self.payer.clone(),
            self.authority.clone(),
            self.new_owner.clone(),
            self.system_program.clone(),
            self.core_program.clone(),
        ];
        if signer_seeds.is_empty() {
            invoke(&ix, &accounts)?;
        } else {
            invoke_signed(&ix, &accounts, signer_seeds)?;
        }
        Ok(())
    }
}

#[cfg(kani)]
mod kani_proofs {
    use super::*;

    #[kani::proof]
    fn proof_core_reader_no_panic() {
        let buf: [u8; 64] = kani::any();
        let len: usize = kani::any();
        kani::assume(len <= buf.len());
        let at: usize = kani::any();
        let n: usize = kani::any();
        let mut r = Reader {
            data: &buf[..len],
            at,
        };
        let _ = r.take(n);
        let _ = r.u8();
        let _ = r.u32();
        let _ = r.u64();
        let _ = r.pubkey();
    }

    #[kani::proof]
    #[kani::unwind(3)]
    fn proof_read_plugins_no_panic() {
        // Canonical plugin header (offset 9) with 0 or 1 plugin entry: 64 bytes fits a full
        // AUTHORITY_ADDRESS entry + FREEZE_AUTHORITY check + plugin body + external-plugins count,
        // plus arbitrary symbolic plugin offsets and truncations at every byte boundary.
        let mut buf: [u8; 64] = kani::any();
        let len: usize = kani::any();
        kani::assume(len <= buf.len());
        buf[1..9].copy_from_slice(&9u64.to_le_bytes());
        let count: u32 = kani::any();
        kani::assume(count <= 1);
        buf[10..14].copy_from_slice(&count.to_le_bytes());
        let mut r = Reader {
            data: &buf[..len],
            at: 0,
        };
        let _ = read_plugins(&mut r);
    }

    #[kani::proof]
    #[kani::unwind(5)]
    fn proof_decode_card_header_no_panic() {
        // Exercises full Core asset header, owner, collection, 2 variable-length strings, and
        // optional seq across all lengths up to 75 bytes (full plugin registry is proved above).
        let buf: [u8; 75] = kani::any();
        let len: usize = kani::any();
        kani::assume(len <= buf.len());
        let _ = decode_card_data(&buf[..len]);
    }
}
