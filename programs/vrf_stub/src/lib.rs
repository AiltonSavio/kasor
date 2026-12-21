use solana_program::{
    account_info::AccountInfo,
    entrypoint,
    entrypoint::ProgramResult,
    instruction::{AccountMeta, Instruction},
    program::invoke_signed,
    program_error::ProgramError,
    pubkey::Pubkey,
};

entrypoint!(process);

/// The real program's scoped request, regular priority.
const REQUEST: u8 = 10;
/// Test only: deliver the callback the data names, signed as the real program signs it.
const DELIVER: u8 = 255;
const IDENTITY: &[u8] = b"identity";

fn process(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    match data.first() {
        Some(&REQUEST) => request(accounts, data),
        Some(&DELIVER) => deliver(program_id, accounts, data.get(1..).unwrap_or_default()),
        _ => Err(ProgramError::InvalidInstructionData),
    }
}

// Accounts as the real request takes them: 0 payer, 1 the caller's identity, 2 queue, 3 system program, 4 slot hashes.
// Data: discriminator (8), caller seed (32), callback program (32), then the callback's discriminator, accounts, args.
fn request(accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [payer, identity, queue, _, _, ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    let callback_program: [u8; 32] = data
        .get(40..72)
        .and_then(|bytes| bytes.try_into().ok())
        .ok_or(ProgramError::InvalidInstructionData)?;
    let (expected, _) =
        Pubkey::find_program_address(&[IDENTITY], &Pubkey::new_from_array(callback_program));
    if !payer.is_signer || !identity.is_signer || !queue.is_writable {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if *identity.key != expected {
        return Err(ProgramError::InvalidSeeds);
    }
    Ok(())
}

// Accounts: 0 the callback's program, 1 this program's identity for it, then the callback's own accounts.
fn deliver(program_id: &Pubkey, accounts: &[AccountInfo], callback_data: &[u8]) -> ProgramResult {
    let [callback_program, identity, rest @ ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    let (expected, bump) =
        Pubkey::find_program_address(&[IDENTITY, callback_program.key.as_ref()], program_id);
    if *identity.key != expected {
        return Err(ProgramError::InvalidSeeds);
    }
    let mut metas = vec![AccountMeta::new_readonly(*identity.key, true)];
    metas.extend(rest.iter().map(|account| AccountMeta {
        pubkey: *account.key,
        is_signer: false,
        is_writable: account.is_writable,
    }));
    let mut infos = vec![identity.clone()];
    infos.extend(rest.iter().cloned());
    invoke_signed(
        &Instruction {
            program_id: *callback_program.key,
            accounts: metas,
            data: callback_data.to_vec(),
        },
        &infos,
        &[&[IDENTITY, callback_program.key.as_ref(), &[bump]]],
    )
}
