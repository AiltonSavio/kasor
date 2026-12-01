//! The upgradeable loader's two accounts that `initialize` reads, decoded by hand. Anchor's `ProgramData` and
//! `Program::programdata_address` decode them with bincode, which links serde's decoder and its float formatting into
//! the program. This decoder accepts and refuses exactly the bytes `bincode::deserialize::<UpgradeableLoaderState>`
//! does (`tests/loader_state.rs` compares the two), and the errors below are the ones Anchor returned.
use anchor_lang::prelude::*;
use anchor_lang::solana_program::bpf_loader_upgradeable;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum LoaderState {
    Uninitialized,
    Buffer {
        authority_address: Option<Pubkey>,
    },
    Program {
        programdata_address: Pubkey,
    },
    ProgramData {
        slot: u64,
        upgrade_authority_address: Option<Pubkey>,
    },
}

fn pubkey(data: &[u8], at: usize) -> Option<Pubkey> {
    let bytes: [u8; 32] = data.get(at..at.checked_add(32)?)?.try_into().ok()?;
    Some(Pubkey::new_from_array(bytes))
}

fn optional_pubkey(data: &[u8], at: usize) -> Option<Option<Pubkey>> {
    match *data.get(at)? {
        0 => Some(None),
        1 => Some(Some(pubkey(data, at.checked_add(1)?)?)),
        _ => None,
    }
}

/// `None` where bincode fails: a short account, a variant above 3, or an `Option` tag other than 0 and 1. Bytes after
/// the value are ignored, as bincode ignores them.
pub fn decode_loader_state(data: &[u8]) -> Option<LoaderState> {
    let variant = u32::from_le_bytes(data.get(0..4)?.try_into().ok()?);
    match variant {
        0 => Some(LoaderState::Uninitialized),
        1 => Some(LoaderState::Buffer {
            authority_address: optional_pubkey(data, 4)?,
        }),
        2 => Some(LoaderState::Program {
            programdata_address: pubkey(data, 4)?,
        }),
        3 => Some(LoaderState::ProgramData {
            slot: u64::from_le_bytes(data.get(4..12)?.try_into().ok()?),
            upgrade_authority_address: optional_pubkey(data, 12)?,
        }),
        _ => None,
    }
}

/// What `Program::programdata_address` returns: the ProgramData address of a program the upgradeable loader owns, and
/// `None` for a program of another loader.
pub fn programdata_address(program: &AccountInfo) -> Result<Option<Pubkey>> {
    if *program.owner != bpf_loader_upgradeable::ID {
        return Ok(None);
    }
    let data = program.try_borrow_data()?;
    match decode_loader_state(&data).ok_or(ProgramError::InvalidAccountData)? {
        LoaderState::Program {
            programdata_address,
        } => Ok(Some(programdata_address)),
        // `Program` has already checked that the account is executable, so it is a program account.
        _ => unreachable!(),
    }
}

/// Anchor's `ProgramData`, without bincode.
#[derive(Clone)]
pub struct UpgradeableProgramData {
    pub slot: u64,
    pub upgrade_authority_address: Option<Pubkey>,
}

impl AccountDeserialize for UpgradeableProgramData {
    fn try_deserialize(buf: &mut &[u8]) -> Result<Self> {
        Self::try_deserialize_unchecked(buf)
    }

    fn try_deserialize_unchecked(buf: &mut &[u8]) -> Result<Self> {
        match decode_loader_state(buf).ok_or(ProgramError::InvalidAccountData)? {
            LoaderState::ProgramData {
                slot,
                upgrade_authority_address,
            } => Ok(Self {
                slot,
                upgrade_authority_address,
            }),
            _ => Err(anchor_lang::error::ErrorCode::AccountNotProgramData.into()),
        }
    }
}

impl AccountSerialize for UpgradeableProgramData {
    fn try_serialize<W: std::io::Write>(&self, _writer: &mut W) -> Result<()> {
        Ok(())
    }
}

impl Owner for UpgradeableProgramData {
    fn owner() -> Pubkey {
        bpf_loader_upgradeable::ID
    }
}

#[cfg(feature = "idl-build")]
mod idl_build {
    use super::*;

    impl anchor_lang::IdlBuild for UpgradeableProgramData {}
    impl anchor_lang::Discriminator for UpgradeableProgramData {
        const DISCRIMINATOR: &'static [u8] = &[];
    }
}
