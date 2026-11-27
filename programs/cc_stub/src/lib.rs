//! A test double loaded at `cc_buyback`'s address. It answers `authorize_and_pay` like the real program, paying the
//! seller's token account from the treasury with the policy PDA as the treasury's delegate, but the amount depends on
//! the memo's prefix: `exact:` pays the price, `short:` one less, `long:` one more, `none:` nothing, and `debit:` pays
//! the price and then takes one unit back out of the seller's account with the seller's signature.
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

const TOKEN: Pubkey = pubkey!("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const TRANSFER_CHECKED: u8 = 12;
const USDC_DECIMALS: u8 = 6;

fn transfer<'a>(
    token_program: &AccountInfo<'a>,
    from: &AccountInfo<'a>,
    mint: &AccountInfo<'a>,
    to: &AccountInfo<'a>,
    authority: &AccountInfo<'a>,
    amount: u64,
    seeds: &[&[&[u8]]],
) -> ProgramResult {
    if amount == 0 {
        return Ok(());
    }
    let mut data = vec![TRANSFER_CHECKED];
    data.extend_from_slice(&amount.to_le_bytes());
    data.push(USDC_DECIMALS);
    let ix = Instruction {
        program_id: TOKEN,
        accounts: vec![
            AccountMeta::new(*from.key, false),
            AccountMeta::new_readonly(*mint.key, false),
            AccountMeta::new(*to.key, false),
            AccountMeta::new_readonly(*authority.key, true),
        ],
        data,
    };
    invoke_signed(
        &ix,
        &[
            from.clone(),
            mint.clone(),
            to.clone(),
            authority.clone(),
            token_program.clone(),
        ],
        seeds,
    )
}

// Accounts as in authorize_and_pay: 0 policy, 1 seller authority, 4 treasury token, 5 seller token, 6 mint, 11 token program.
// Data: discriminator (8), price u64, quote id u64, expires at i64, memo (u32 length, bytes).
fn process(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [policy, seller, _, _, treasury_token, seller_token, mint, _, _, _, _, token_program, _, ..] =
        accounts
    else {
        return Err(ProgramError::InvalidInstructionData);
    };
    let price_bytes: [u8; 8] = data
        .get(8..16)
        .and_then(|slice| slice.try_into().ok())
        .ok_or(ProgramError::InvalidInstructionData)?;
    let memo = data.get(36..).ok_or(ProgramError::InvalidInstructionData)?;
    let price = u64::from_le_bytes(price_bytes);
    let (policy_pda, bump) = Pubkey::find_program_address(&[b"policy"], program_id);
    if policy_pda != *policy.key {
        return Err(ProgramError::InvalidSeeds);
    }
    let paid = if memo.starts_with(b"short:") {
        price.saturating_sub(1)
    } else if memo.starts_with(b"long:") {
        price.saturating_add(1)
    } else if memo.starts_with(b"none:") {
        0
    } else {
        price
    };
    let seeds: &[&[&[u8]]] = &[&[b"policy", &[bump]]];
    transfer(
        token_program,
        treasury_token,
        mint,
        seller_token,
        policy,
        paid,
        seeds,
    )?;
    if memo.starts_with(b"debit:") {
        transfer(
            token_program,
            seller_token,
            mint,
            treasury_token,
            seller,
            1,
            &[],
        )?;
    }
    Ok(())
}
