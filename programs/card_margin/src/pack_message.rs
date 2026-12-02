//! Collector Crypt's pack message (ticket 77, ADR 0007): the legacy transaction message Collector Crypt builds and signs
//! for one pack. `pay_pack` reads it from an Ed25519 instruction to learn whom the pack was asked for, its price, its memo
//! and where it is paid, and accepts exactly the shape the server's purchase template accepts
//! (`apps/web/src/server/purchases/packTx.ts`): compute budget, the memo `cc-<uuid>:open`, one transferChecked of six-decimal
//! USDC from the asker to Collector Crypt's treasury, compute budget, nothing after.
use crate::errors::{check, fail, CardMarginError};
use anchor_lang::prelude::*;

pub const COMPUTE_BUDGET_PROGRAM: Pubkey = pubkey!("ComputeBudget111111111111111111111111111111");
pub const MEMO_PROGRAM: Pubkey = pubkey!("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
/// `cc-` and a lowercase UUID, then `:open`.
pub const PACK_MEMO_LEN: usize = 44;
const TRANSFER_CHECKED: u8 = 12;
const USDC_DECIMALS: u8 = 6;
const SET_COMPUTE_UNIT_LIMIT: u8 = 2;
const SET_COMPUTE_UNIT_PRICE: u8 = 3;

/// What one pack message says. `requester` is its second signer: the wallet that asked for the pack and that the pack's
/// Card is delivered to.
#[derive(Debug, PartialEq, Eq)]
pub struct PackMessage<'a> {
    pub fee_payer: Pubkey,
    pub requester: Pubkey,
    pub memo: &'a [u8],
    pub source: Pubkey,
    pub mint: Pubkey,
    pub destination: Pubkey,
    pub amount: u64,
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
            .ok_or(CardMarginError::PackMalformed)?;
        let bytes = self
            .data
            .get(self.at..end)
            .ok_or(CardMarginError::PackMalformed)?;
        self.at = end;
        Ok(bytes)
    }

    fn byte(&mut self) -> Result<u8> {
        self.take(1)?
            .first()
            .copied()
            .ok_or_else(|| fail(CardMarginError::PackMalformed))
    }

    /// A compact-u16 length.
    fn length(&mut self) -> Result<usize> {
        let mut value: usize = 0;
        for shift in [0u32, 7, 14] {
            let b = self.byte()?;
            value |= usize::from(b & 0x7f) << shift;
            if b & 0x80 == 0 {
                return Ok(value);
            }
        }
        Err(fail(CardMarginError::PackMalformed))
    }

    fn key(&mut self) -> Result<Pubkey> {
        let bytes: [u8; 32] = self
            .take(32)?
            .try_into()
            .map_err(|_| fail(CardMarginError::PackMalformed))?;
        Ok(Pubkey::new_from_array(bytes))
    }
}

struct Ix<'a> {
    program: Pubkey,
    accounts: Vec<Pubkey>,
    data: &'a [u8],
}

fn instruction<'a>(r: &mut Reader<'a>, keys: &[Pubkey]) -> Result<Ix<'a>> {
    let key_at = |i: u8| {
        keys.get(usize::from(i))
            .copied()
            .ok_or_else(|| fail(CardMarginError::PackMalformed))
    };
    let program = key_at(r.byte()?)?;
    let count = r.length()?;
    let mut accounts = Vec::with_capacity(count);
    for _ in 0..count {
        accounts.push(key_at(r.byte()?)?);
    }
    let len = r.length()?;
    Ok(Ix {
        program,
        accounts,
        data: r.take(len)?,
    })
}

/// `cc-xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx:open` with lowercase hex digits.
pub fn is_pack_memo(memo: &[u8]) -> bool {
    let Some(uuid) = memo
        .strip_prefix(b"cc-")
        .and_then(|m| m.strip_suffix(b":open"))
    else {
        return false;
    };
    uuid.len() == 36
        && uuid.iter().enumerate().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => *c == b'-',
            _ => c.is_ascii_digit() || (b'a'..=b'f').contains(c),
        })
}

pub fn parse_pack_message(message: &[u8]) -> Result<PackMessage<'_>> {
    let mut r = Reader {
        data: message,
        at: 0,
    };
    let header = r.take(3)?;
    // a legacy message: a versioned one starts with its version's top bit set
    check!(
        header.first() == Some(&2) && header.get(1) == Some(&1),
        CardMarginError::PackMalformed
    );
    let key_count = r.length()?;
    let mut keys = Vec::with_capacity(key_count);
    for _ in 0..key_count {
        keys.push(r.key()?);
    }
    r.take(32)?; // the recent blockhash
    check!(r.length()? == 4, CardMarginError::PackMalformed);
    let budget_limit = instruction(&mut r, &keys)?;
    let memo = instruction(&mut r, &keys)?;
    let transfer = instruction(&mut r, &keys)?;
    let budget_price = instruction(&mut r, &keys)?;
    check!(r.at == message.len(), CardMarginError::PackMalformed);

    let (fee_payer, requester) = match keys.as_slice() {
        [fee_payer, requester, ..] => (*fee_payer, *requester),
        _ => return Err(fail(CardMarginError::PackMalformed)),
    };
    check!(
        budget_limit.program == COMPUTE_BUDGET_PROGRAM
            && budget_limit.accounts.is_empty()
            && budget_limit.data.len() == 5
            && budget_limit.data.first() == Some(&SET_COMPUTE_UNIT_LIMIT),
        CardMarginError::PackMalformed
    );
    check!(
        budget_price.program == COMPUTE_BUDGET_PROGRAM
            && budget_price.accounts.is_empty()
            && budget_price.data.len() == 9
            && budget_price.data.first() == Some(&SET_COMPUTE_UNIT_PRICE),
        CardMarginError::PackMalformed
    );
    check!(
        memo.program == MEMO_PROGRAM && memo.accounts.is_empty() && is_pack_memo(memo.data),
        CardMarginError::PackMalformed
    );
    check!(
        transfer.program == anchor_spl::token::ID
            && transfer.data.len() == 10
            && transfer.data.first() == Some(&TRANSFER_CHECKED)
            && transfer.data.get(9) == Some(&USDC_DECIMALS),
        CardMarginError::PackMalformed
    );
    let (source, mint, destination) = match transfer.accounts.as_slice() {
        [source, mint, destination, authority] if *authority == requester => {
            (*source, *mint, *destination)
        }
        [source, mint, destination, authority, signer]
            if *authority == requester && *signer == requester =>
        {
            (*source, *mint, *destination)
        }
        _ => return Err(fail(CardMarginError::PackMalformed)),
    };
    let amount: [u8; 8] = transfer
        .data
        .get(1..9)
        .and_then(|b| b.try_into().ok())
        .ok_or(CardMarginError::PackMalformed)?;
    Ok(PackMessage {
        fee_payer,
        requester,
        memo: memo.data,
        source,
        mint,
        destination,
        amount: u64::from_le_bytes(amount),
    })
}
