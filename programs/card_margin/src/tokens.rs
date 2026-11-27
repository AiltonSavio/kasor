//! Helpers shared by the instructions that pay out of the Custody, the Pool and the Claim account.
use crate::errors::CardMarginError;
use crate::state::{CLAIM_SEED, POOL_SEED};
use anchor_lang::prelude::*;
use anchor_spl::token::{self, TokenAccount};

pub fn pool_authority(bump: u8) -> Result<Pubkey> {
    Pubkey::create_program_address(&[POOL_SEED, &[bump]], &crate::ID)
        .map_err(|_| error!(CardMarginError::WrongPoolToken))
}

pub fn claim_authority(player: &Pubkey) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[CLAIM_SEED, player.as_ref()], &crate::ID)
}

pub struct TokenView {
    pub mint: Pubkey,
    pub owner: Pubkey,
    pub amount: u64,
    pub frozen: bool,
}

/// Reads an initialized classic SPL token account, or `None` when the account is anything else.
pub fn read_token_account(account: &AccountInfo) -> Option<TokenView> {
    if *account.owner != token::ID {
        return None;
    }
    let data = account.try_borrow_data().ok()?;
    let state = *data.get(108)?;
    if data.len() != TokenAccount::LEN || state == 0 {
        return None;
    }
    Some(TokenView {
        mint: Pubkey::new_from_array(data.get(0..32)?.try_into().ok()?),
        owner: Pubkey::new_from_array(data.get(32..64)?.try_into().ok()?),
        amount: u64::from_le_bytes(data.get(64..72)?.try_into().ok()?),
        frozen: state == 2,
    })
}

#[cfg(kani)]
mod kani_proofs {
    use super::*;

    #[kani::proof]
    fn proof_read_token_account_no_panic() {
        let key = Pubkey::new_from_array([0u8; 32]);
        let owner = token::ID;
        let mut lamports = 0u64;
        let mut buf: [u8; 170] = kani::any();
        let len: usize = kani::any();
        kani::assume(len <= buf.len());
        let info = AccountInfo::new(
            &key,
            false,
            false,
            &mut lamports,
            &mut buf[..len],
            &owner,
            false,
            0,
        );
        if let Some(view) = read_token_account(&info) {
            assert_eq!(len, TokenAccount::LEN);
            assert_eq!(view.frozen, buf[108] == 2);
        }
    }
}
