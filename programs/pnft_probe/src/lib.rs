//! THROWAWAY. Moves a pNFT out of a program-derived owner through the real Token Metadata `TransferV1`, to measure what
//! the real binaries do (rule set, lamport flows). Nothing here is the final design; the tests that drive it are.
//!
//! Accounts, for every instruction: the 17 accounts of `TransferV1` in Token Metadata's order, then Token Metadata's
//! program, then (tag 1 only) a probe-owned stand-in for the Loan account and the Player's wallet. The Custody PDA is
//! `["custody", mint]` under this program and signs as the source's owner and as the authority; the payer is passed as
//! a signer by the transaction.
use solana_program::{
    account_info::AccountInfo,
    entrypoint,
    entrypoint::ProgramResult,
    instruction::{AccountMeta, Instruction},
    program::invoke_signed,
    program_error::ProgramError,
    pubkey,
    pubkey::Pubkey,
};

entrypoint!(process);

const TOKEN_METADATA: Pubkey = pubkey!("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");
const TRANSFER_V1: u8 = 49;
const CUSTODY_SEED: &[u8] = b"custody";

fn process(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let (tag, rest) = data
        .split_first()
        .ok_or(ProgramError::InvalidInstructionData)?;
    if accounts.len() < 18 {
        return Err(ProgramError::NotEnoughAccountKeys);
    }
    let amount = u64::from_le_bytes(
        rest.get(..8)
            .ok_or(ProgramError::InvalidInstructionData)?
            .try_into()
            .unwrap(),
    );
    let mint = accounts[4].key;
    let (custody, bump) = Pubkey::find_program_address(&[CUSTODY_SEED, mint.as_ref()], program_id);
    // Token Metadata's TransferV1 account metas, in its order. The Custody signs as owner and authority; the payer
    // signs through the transaction. Optional accounts that are absent are passed as Token Metadata's own address.
    let transfer_data = {
        let mut d = vec![TRANSFER_V1, 0];
        d.extend_from_slice(&amount.to_le_bytes());
        d.push(0);
        d
    };
    let metas: Vec<AccountMeta> = accounts[..17]
        .iter()
        .enumerate()
        .map(|(i, a)| {
            let signer = a.key == &custody || (i == 10 && a.is_signer);
            if a.is_writable {
                AccountMeta::new(*a.key, signer)
            } else {
                AccountMeta::new_readonly(*a.key, signer)
            }
        })
        .collect();
    let ix = Instruction {
        program_id: TOKEN_METADATA,
        accounts: metas,
        data: transfer_data,
    };
    if accounts[17].key != &TOKEN_METADATA {
        return Err(ProgramError::IncorrectProgramId);
    }
    invoke_signed(&ix, accounts, &[&[CUSTODY_SEED, mint.as_ref(), &[bump]]])?;

    if *tag == 1 {
        // Close the stand-in Loan to the Player by direct lamport movement, as an Anchor `close` does after the call.
        let (loan, player) = (&accounts[18], &accounts[19]);
        let lamports = loan.lamports();
        **loan.try_borrow_mut_lamports()? = 0;
        **player.try_borrow_mut_lamports()? = player
            .lamports()
            .checked_add(lamports)
            .ok_or(ProgramError::ArithmeticOverflow)?;
        loan.realloc(0, false)?;
        loan.assign(&solana_program::system_program::ID);
    }
    Ok(())
}
