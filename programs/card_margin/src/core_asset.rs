//! Reading and moving Metaplex Core assets without the `mpl-core` crate.
use crate::errors::CardMarginError;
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
    fn take(&mut self, n: usize) -> Result<&'a [u8]> {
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

    fn u8(&mut self) -> Result<u8> {
        self.take(1)?
            .first()
            .copied()
            .ok_or_else(|| error!(CardMarginError::MalformedCard))
    }

    fn u32(&mut self) -> Result<u32> {
        let bytes: [u8; 4] = self
            .take(4)?
            .try_into()
            .map_err(|_| CardMarginError::MalformedCard)?;
        Ok(u32::from_le_bytes(bytes))
    }

    fn u64(&mut self) -> Result<u64> {
        let bytes: [u8; 8] = self
            .take(8)?
            .try_into()
            .map_err(|_| CardMarginError::MalformedCard)?;
        Ok(u64::from_le_bytes(bytes))
    }

    fn pubkey(&mut self) -> Result<Pubkey> {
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
    require_keys_eq!(*account.owner, CORE_PROGRAM, CardMarginError::NotACoreAsset);
    let data = account.try_borrow_data()?;
    let mut r = Reader { data: &data, at: 0 };
    require!(r.u8()? == KEY_ASSET_V1, CardMarginError::NotACoreAsset);
    let owner = r.pubkey()?;
    require!(
        r.u8()? == UPDATE_AUTHORITY_COLLECTION,
        CardMarginError::CollectionMismatch
    );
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

fn read_plugins(r: &mut Reader) -> Result<()> {
    require!(
        r.u8()? == KEY_PLUGIN_HEADER_V1,
        CardMarginError::MalformedCard
    );
    let registry = usize::try_from(r.u64()?).map_err(|_| CardMarginError::MalformedCard)?;
    let data = r.data;
    let mut r = Reader { data, at: registry };
    require!(
        r.u8()? == KEY_PLUGIN_REGISTRY_V1,
        CardMarginError::MalformedCard
    );
    for _ in 0..r.u32()? {
        let plugin = r.u8()?;
        let authority = r.u8()?;
        let allowed = match authority {
            AUTHORITY_ADDRESS => r.pubkey()? == FREEZE_AUTHORITY,
            AUTHORITY_UPDATE_AUTHORITY => true,
            _ => false,
        };
        let offset = usize::try_from(r.u64()?).map_err(|_| CardMarginError::MalformedCard)?;
        require!(
            plugin == PLUGIN_PERMANENT_FREEZE_DELEGATE && allowed,
            CardMarginError::CardHasForeignPlugin
        );
        let mut at = Reader { data, at: offset };
        require!(
            at.u8()? == PLUGIN_PERMANENT_FREEZE_DELEGATE,
            CardMarginError::MalformedCard
        );
        require!(at.u8()? == 0, CardMarginError::CardFrozen);
    }
    require!(r.u32()? == 0, CardMarginError::CardHasForeignPlugin);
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
