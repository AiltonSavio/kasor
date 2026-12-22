//! The Vault's signed payment for one Pack, read strictly. It is the lending program's reader (`kasor::pack_message`)
//! with the memo the Vault has written since December 2026: `cc-<uuid>:open:v<pool version>:c<terms hash>`.
use crate::RoomError;
use anchor_lang::prelude::*;

pub const TOKEN_PROGRAM: Pubkey = pubkey!("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
/// The longest memo a slot keeps: an id of 39 bytes, `:open:v`, up to ten digits, `:c` and 64 hex digits.
pub const PACK_MEMO_MAX: usize = 122;
/// A Pack's id at the head of its memo: `cc-` and a UUID.
pub const PACK_ID_LEN: usize = 39;

macro_rules! check {
    ($invariant:expr) => {
        if !($invariant) {
            return Err(fail());
        }
    };
}

fn fail() -> Error {
    error!(RoomError::PackMalformed)
}

pub const COMPUTE_BUDGET_PROGRAM: Pubkey = pubkey!("ComputeBudget111111111111111111111111111111");
pub const MEMO_PROGRAM: Pubkey = pubkey!("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const TRANSFER_CHECKED: u8 = 12;
const USDC_DECIMALS: u8 = 6;
const SET_COMPUTE_UNIT_LIMIT: u8 = 2;
const SET_COMPUTE_UNIT_PRICE: u8 = 3;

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
        let end = self.at.checked_add(n).ok_or(RoomError::PackMalformed)?;
        let bytes = self
            .data
            .get(self.at..end)
            .ok_or(RoomError::PackMalformed)?;
        self.at = end;
        Ok(bytes)
    }

    fn byte(&mut self) -> Result<u8> {
        self.take(1)?.first().copied().ok_or_else(fail)
    }

    fn length(&mut self) -> Result<usize> {
        let mut value: usize = 0;
        for shift in [0u32, 7, 14] {
            let b = self.byte()?;
            value |= usize::from(b & 0x7f) << shift;
            if b & 0x80 == 0 {
                return Ok(value);
            }
        }
        Err(fail())
    }

    fn left(&self) -> usize {
        self.data.len().saturating_sub(self.at)
    }

    /// A count of items at least `size` bytes each, refused when the bytes left cannot hold them.
    fn count(&mut self, size: usize) -> Result<usize> {
        let count = self.length()?;
        check!(count.saturating_mul(size) <= self.left());
        Ok(count)
    }

    fn key(&mut self) -> Result<Pubkey> {
        let bytes: [u8; 32] = self.take(32)?.try_into().map_err(|_| fail())?;
        Ok(Pubkey::new_from_array(bytes))
    }
}

struct Ix<'a> {
    program: Pubkey,
    accounts: Vec<Pubkey>,
    data: &'a [u8],
}

fn instruction<'a>(r: &mut Reader<'a>, keys: &[Pubkey]) -> Result<Ix<'a>> {
    let key_at = |i: u8| keys.get(usize::from(i)).copied().ok_or_else(fail);
    let program = key_at(r.byte()?)?;
    let count = r.count(1)?;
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

fn is_uuid(text: &[u8]) -> bool {
    text.len() == 36
        && text.iter().enumerate().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => *c == b'-',
            _ => c.is_ascii_digit() || (b'a'..=b'f').contains(c),
        })
}

/// `cc-<uuid>:open:v<digits>:c<64 lowercase hex>`, and nothing shorter: a memo without its terms opens no Pack.
pub fn is_pack_memo(memo: &[u8]) -> bool {
    let mut parts = memo.split(|byte| *byte == b':');
    let (Some(id), Some(open), Some(version), Some(terms), None) = (
        parts.next(),
        parts.next(),
        parts.next(),
        parts.next(),
        parts.next(),
    ) else {
        return false;
    };
    let lower_hex = |c: &u8| c.is_ascii_digit() || (b'a'..=b'f').contains(c);
    id.strip_prefix(b"cc-").is_some_and(is_uuid)
        && open == b"open"
        && version
            .strip_prefix(b"v")
            .is_some_and(|n| (1..=10).contains(&n.len()) && n.iter().all(u8::is_ascii_digit))
        && terms
            .strip_prefix(b"c")
            .is_some_and(|hash| hash.len() == 64 && hash.iter().all(lower_hex))
}

pub fn parse_pack_message(message: &[u8]) -> Result<PackMessage<'_>> {
    let mut r = Reader {
        data: message,
        at: 0,
    };
    let header = r.take(3)?;
    // a legacy message: a versioned one starts with its version's top bit set
    check!(header.first() == Some(&2) && header.get(1) == Some(&1));
    let key_count = r.count(32)?;
    let mut keys = Vec::with_capacity(key_count);
    for _ in 0..key_count {
        keys.push(r.key()?);
    }
    r.take(32)?;
    check!(r.length()? == 4);
    let budget_limit = instruction(&mut r, &keys)?;
    let memo = instruction(&mut r, &keys)?;
    let transfer = instruction(&mut r, &keys)?;
    let budget_price = instruction(&mut r, &keys)?;
    check!(r.at == message.len());

    let (fee_payer, requester) = match keys.as_slice() {
        [fee_payer, requester, ..] => (*fee_payer, *requester),
        _ => return Err(fail()),
    };
    check!(
        budget_limit.program == COMPUTE_BUDGET_PROGRAM
            && budget_limit.accounts.is_empty()
            && budget_limit.data.len() == 5
            && budget_limit.data.first() == Some(&SET_COMPUTE_UNIT_LIMIT)
    );
    check!(
        budget_price.program == COMPUTE_BUDGET_PROGRAM
            && budget_price.accounts.is_empty()
            && budget_price.data.len() == 9
            && budget_price.data.first() == Some(&SET_COMPUTE_UNIT_PRICE)
    );
    check!(memo.program == MEMO_PROGRAM && memo.accounts.is_empty() && is_pack_memo(memo.data));
    check!(
        transfer.program == TOKEN_PROGRAM
            && transfer.data.len() == 10
            && transfer.data.first() == Some(&TRANSFER_CHECKED)
            && transfer.data.get(9) == Some(&USDC_DECIMALS)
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
        _ => return Err(fail()),
    };
    let amount: [u8; 8] = transfer
        .data
        .get(1..9)
        .and_then(|b| b.try_into().ok())
        .ok_or(RoomError::PackMalformed)?;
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
