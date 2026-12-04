use anchor_lang::prelude::{AccountInfo, Pubkey};
use anchor_lang::solana_program::bpf_loader_upgradeable;
use anchor_lang::solana_program::bpf_loader_upgradeable::UpgradeableLoaderState;
use anchor_lang::solana_program::program_error::ProgramError;
use kasor::loader_state::{decode_loader_state, programdata_address, LoaderState};
use proptest::prelude::*;

fn by_bincode(data: &[u8]) -> Option<LoaderState> {
    let state = bincode::deserialize::<UpgradeableLoaderState>(data).ok()?;
    Some(match state {
        UpgradeableLoaderState::Uninitialized => LoaderState::Uninitialized,
        UpgradeableLoaderState::Buffer { authority_address } => {
            LoaderState::Buffer { authority_address }
        }
        UpgradeableLoaderState::Program {
            programdata_address,
        } => LoaderState::Program {
            programdata_address,
        },
        UpgradeableLoaderState::ProgramData {
            slot,
            upgrade_authority_address,
        } => LoaderState::ProgramData {
            slot,
            upgrade_authority_address,
        },
    })
}

fn loader_like() -> impl Strategy<Value = Vec<u8>> {
    (
        prop_oneof![0u32..6, any::<u32>()],
        proptest::collection::vec(any::<u8>(), 0..64),
        0u8..3,
        0usize..64,
    )
        .prop_map(|(variant, mut tail, tag, len)| {
            for at in [0, 8] {
                if let Some(byte) = tail.get_mut(at) {
                    *byte = tag;
                }
            }
            tail.truncate(len);
            let mut data = variant.to_le_bytes().to_vec();
            data.extend_from_slice(&tail);
            data
        })
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(20_000))]

    #[test]
    fn decodes_what_bincode_decodes(data in loader_like()) {
        prop_assert_eq!(decode_loader_state(&data), by_bincode(&data));
    }

    #[test]
    fn decodes_arbitrary_bytes_as_bincode_does(data in proptest::collection::vec(any::<u8>(), 0..64)) {
        prop_assert_eq!(decode_loader_state(&data), by_bincode(&data));
    }
}

#[test]
fn every_variant_and_every_truncation_matches_bincode() {
    let key = [7u8; 32];
    let mut cases: Vec<Vec<u8>> = Vec::new();
    for variant in 0u32..5 {
        for tag in 0u8..3 {
            let mut data = variant.to_le_bytes().to_vec();
            if variant == 3 {
                data.extend_from_slice(&528_345_800u64.to_le_bytes());
            }
            if variant == 1 || variant == 3 {
                data.push(tag);
            }
            data.extend_from_slice(&key);
            data.extend_from_slice(&[9, 9, 9]);
            cases.push(data);
        }
    }
    let mut matched_some = 0;
    for case in cases {
        for len in 0..=case.len() {
            let data = &case[..len];
            let ours = decode_loader_state(data);
            assert_eq!(ours, by_bincode(data), "{data:?}");
            matched_some += usize::from(ours.is_some());
        }
    }
    assert!(
        matched_some > 100,
        "the cases never decoded: {matched_some}"
    );
}

fn programdata_address_of(state: &UpgradeableLoaderState) -> anchor_lang::Result<Option<Pubkey>> {
    let key = Pubkey::new_unique();
    let owner = bpf_loader_upgradeable::ID;
    let mut lamports = 1;
    let mut data = bincode::serialize(state).unwrap();
    let info = AccountInfo::new(
        &key,
        false,
        false,
        &mut lamports,
        &mut data,
        &owner,
        true,
        0,
    );
    programdata_address(&info)
}

#[test]
fn a_loader_account_that_is_not_a_program_is_an_error_not_a_panic() {
    let programdata = Pubkey::new_unique();
    assert_eq!(
        programdata_address_of(&UpgradeableLoaderState::Program {
            programdata_address: programdata
        })
        .unwrap(),
        Some(programdata)
    );
    for state in [
        UpgradeableLoaderState::Uninitialized,
        UpgradeableLoaderState::Buffer {
            authority_address: None,
        },
        UpgradeableLoaderState::ProgramData {
            slot: 7,
            upgrade_authority_address: Some(Pubkey::new_unique()),
        },
    ] {
        assert_eq!(
            programdata_address_of(&state),
            Err(ProgramError::InvalidAccountData.into()),
            "{state:?}"
        );
    }
}
