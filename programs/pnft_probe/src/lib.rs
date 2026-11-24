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
    if *tag == 2 {
        return settle(program_id, accounts, rest);
    }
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

const SPL_TOKEN: Pubkey = pubkey!("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const AUTHORIZE_AND_PAY: [u8; 8] = [196, 1, 233, 204, 98, 232, 22, 54];

/// Tag 2: the whole pNFT Settle shape, as direct children in this order: `TransferV1` to Collector Crypt's destination,
/// SPL `CloseAccount` of the emptied pNFT token account to the rent destination, `cc_buyback::authorize_and_pay`; then
/// the receipt account's increase is paid out (the debt to the Pool, the rest to the Player's side).
///
/// Data after the tag: price u64, quote id u64, expires at i64, memo (u32 length and bytes), debt u64.
/// Accounts: 0 caller (signer, payer), 1 custody PDA, 2 mint, 3 custody pNFT token account, 4 destination owner,
/// 5 destination token account, 6 metadata, 7 edition, 8 custody TokenRecord, 9 destination TokenRecord,
/// 10 Token Metadata, 11 Auth Rules, 12 rule set, 13 SPL Token, 14 ATA program, 15 System, 16 instructions sysvar,
/// 17 rent destination, 18 cc policy, 19 treasury token, 20 receipt (the Custody's USDC account), 21 USDC mint,
/// 22 quote marker, 23 rent vault, 24 memo program, 25 cc program, 26 Pool token, 27 the Player's side token.
fn settle(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    if accounts.len() < 28 {
        return Err(ProgramError::NotEnoughAccountKeys);
    }
    let rd = |at: usize, n: usize| {
        data.get(at..at + n)
            .ok_or(ProgramError::InvalidInstructionData)
    };
    let price = u64::from_le_bytes(rd(0, 8)?.try_into().unwrap());
    let memo_len = u32::from_le_bytes(rd(24, 4)?.try_into().unwrap()) as usize;
    let debt = u64::from_le_bytes(rd(28 + memo_len, 8)?.try_into().unwrap());
    let cc_data = {
        let mut d = AUTHORIZE_AND_PAY.to_vec();
        d.extend_from_slice(rd(0, 8)?); // price
        d.extend_from_slice(rd(8, 8)?); // quote id
        d.extend_from_slice(rd(16, 8)?); // expires at
        d.extend_from_slice(rd(24, 4 + memo_len)?); // memo, as a borsh string
        d
    };
    let mint = accounts[2].key;
    let (custody, bump) = Pubkey::find_program_address(&[CUSTODY_SEED, mint.as_ref()], program_id);
    let seeds: &[&[u8]] = &[CUSTODY_SEED, mint.as_ref(), &[bump]];
    if accounts[1].key != &custody {
        return Err(ProgramError::InvalidSeeds);
    }
    let receipt_before = token_amount(&accounts[20])?;

    // 1. TransferV1 to the destination.
    let transfer_accounts: Vec<&AccountInfo> = vec![
        &accounts[3],
        &accounts[1],
        &accounts[5],
        &accounts[4],
        &accounts[2],
        &accounts[6],
        &accounts[7],
        &accounts[8],
        &accounts[9],
        &accounts[1],
        &accounts[0],
        &accounts[15],
        &accounts[16],
        &accounts[13],
        &accounts[14],
        &accounts[11],
        &accounts[12],
    ];
    let writable = [
        true, false, true, false, false, true, false, true, true, false, true, false, false, false,
        false, false, false,
    ];
    let metas: Vec<AccountMeta> = transfer_accounts
        .iter()
        .enumerate()
        .map(|(i, a)| {
            let signer = i == 1 || i == 9 || i == 10;
            if writable[i] {
                AccountMeta::new(*a.key, signer)
            } else {
                AccountMeta::new_readonly(*a.key, signer)
            }
        })
        .collect();
    let mut transfer_data = vec![TRANSFER_V1, 0];
    transfer_data.extend_from_slice(&1u64.to_le_bytes());
    transfer_data.push(0);
    let infos: Vec<AccountInfo> = transfer_accounts
        .iter()
        .map(|a| (*a).clone())
        .chain(std::iter::once(accounts[10].clone()))
        .collect();
    invoke_signed(
        &Instruction {
            program_id: TOKEN_METADATA,
            accounts: metas,
            data: transfer_data,
        },
        &infos,
        &[seeds],
    )?;

    // 2. SPL CloseAccount of the emptied pNFT token account, to the rent destination, the Custody signing.
    invoke_signed(
        &Instruction {
            program_id: SPL_TOKEN,
            accounts: vec![
                AccountMeta::new(*accounts[3].key, false),
                AccountMeta::new(*accounts[17].key, false),
                AccountMeta::new_readonly(*accounts[1].key, true),
            ],
            data: vec![9],
        },
        &[
            accounts[3].clone(),
            accounts[17].clone(),
            accounts[1].clone(),
            accounts[13].clone(),
        ],
        &[seeds],
    )?;

    // 3. authorize_and_pay: the Custody is the seller; the pNFT mint is the asset.
    let order = [18usize, 1, 2, 4, 19, 20, 21, 16, 22, 23, 15, 13, 24];
    let cc_writable = [
        false, false, false, false, true, true, false, false, true, true, false, false, false,
    ];
    let cc_metas: Vec<AccountMeta> = order
        .iter()
        .enumerate()
        .map(|(i, &at)| AccountMeta {
            pubkey: *accounts[at].key,
            is_signer: i == 1,
            is_writable: cc_writable[i],
        })
        .collect();
    let mut cc_infos: Vec<AccountInfo> = order.iter().map(|&at| accounts[at].clone()).collect();
    cc_infos.push(accounts[25].clone());
    invoke_signed(
        &Instruction {
            program_id: *accounts[25].key,
            accounts: cc_metas,
            data: cc_data,
        },
        &cc_infos,
        &[seeds],
    )?;

    // 4. Pay out what the Settle received.
    let receipt_after = token_amount(&accounts[20])?;
    let received = receipt_after
        .checked_sub(receipt_before)
        .ok_or(ProgramError::ArithmeticOverflow)?;
    if received != price {
        return Err(ProgramError::InvalidInstructionData);
    }
    let to_pool = debt.min(receipt_after);
    let to_player = receipt_after - to_pool;
    for (to, amount) in [(26usize, to_pool), (27, to_player)] {
        if amount == 0 {
            continue;
        }
        let mut d = vec![12u8];
        d.extend_from_slice(&amount.to_le_bytes());
        d.push(6);
        invoke_signed(
            &Instruction {
                program_id: SPL_TOKEN,
                accounts: vec![
                    AccountMeta::new(*accounts[20].key, false),
                    AccountMeta::new_readonly(*accounts[21].key, false),
                    AccountMeta::new(*accounts[to].key, false),
                    AccountMeta::new_readonly(*accounts[1].key, true),
                ],
                data: d,
            },
            &[
                accounts[20].clone(),
                accounts[21].clone(),
                accounts[to].clone(),
                accounts[1].clone(),
                accounts[13].clone(),
            ],
            &[seeds],
        )?;
    }
    Ok(())
}

fn token_amount(account: &AccountInfo) -> Result<u64, ProgramError> {
    let data = account.try_borrow_data()?;
    Ok(u64::from_le_bytes(
        data.get(64..72)
            .ok_or(ProgramError::InvalidAccountData)?
            .try_into()
            .unwrap(),
    ))
}
