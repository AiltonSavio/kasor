use crate::errors::{check, check_keys_eq, fail, KasorError};
use crate::tokens;
use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::Instruction;
use anchor_lang::solana_program::program::invoke_signed;
use anchor_spl::associated_token::get_associated_token_address;
use anchor_spl::token::{self, CloseAccount};

pub const TOKEN_METADATA: Pubkey = pubkey!("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");
pub const AUTH_RULES: Pubkey = pubkey!("auth9SigNpDKz4sJJ1DfCTuZrZNSAgh9sFD3rboVmgg");
/// The Metaplex Foundation Rule Set, the same address on both clusters.
pub const FOUNDATION_RULE_SET: Pubkey = pubkey!("eBJLFYPxJmMGKuFwpDWkzxZeUrad92kZRC5BJLpzyT9");
/// Collector Crypt's pNFT collection, the same address on both clusters.
pub const COLLECTOR_CRYPT_PNFT_COLLECTION: Pubkey =
    pubkey!("CCryptWBYktukHDQ2vHGtVcmtjXxYzvw8XNVY64YN2Yf");

const KEY_METADATA_V1: u8 = 4;
pub(crate) const KEY_MASTER_EDITION_V2: u8 = 6;
const KEY_TOKEN_RECORD: u8 = 11;
const TOKEN_STANDARD_PROGRAMMABLE_NFT: u8 = 4;
const TOKEN_STATE_UNLOCKED: u8 = 0;
/// The last token standard and use method Metaplex defines.
const MAX_TOKEN_STANDARD: u8 = 5;
const MAX_USE_METHOD: u8 = 2;
const MAX_NAME_LEN: usize = 32;
const MAX_SYMBOL_LEN: usize = 10;
const MAX_URI_LEN: usize = 200;
const MAX_CREATORS: usize = 5;
const CREATOR_LEN: usize = 34;
pub(crate) const MINT_LEN: usize = 82;
pub(crate) const TOKEN_ACCOUNT_LEN: usize = 165;
const TOKEN_RECORD_LEN: usize = 80;
const TOKEN_RECORD_LEN_WITHOUT_LOCKED_TRANSFER: usize = 47;

struct Reader<'a> {
    data: &'a [u8],
    at: usize,
}

impl<'a> Reader<'a> {
    fn new(data: &'a [u8]) -> Self {
        Reader { data, at: 0 }
    }

    fn take(&mut self, n: usize) -> Option<&'a [u8]> {
        let end = self.at.checked_add(n)?;
        let slice = self.data.get(self.at..end)?;
        self.at = end;
        Some(slice)
    }

    fn u8(&mut self) -> Option<u8> {
        self.take(1)?.first().copied()
    }

    fn u32(&mut self) -> Option<u32> {
        Some(u32::from_le_bytes(self.take(4)?.try_into().ok()?))
    }

    fn u64(&mut self) -> Option<u64> {
        Some(u64::from_le_bytes(self.take(8)?.try_into().ok()?))
    }

    fn pubkey(&mut self) -> Option<Pubkey> {
        Some(Pubkey::new_from_array(self.take(32)?.try_into().ok()?))
    }

    /// Borsh's `bool`: only 0 and 1.
    fn flag(&mut self) -> Option<bool> {
        match self.u8()? {
            0 => Some(false),
            1 => Some(true),
            _ => None,
        }
    }

    /// Borsh's `Option` tag: only 0 and 1.
    fn some(&mut self) -> Option<bool> {
        self.flag()
    }

    /// A length-prefixed string of at most `max` bytes that is valid UTF-8, as Borsh requires of a `String`.
    fn skip_string(&mut self, max: usize) -> Option<()> {
        let len = self.u32()? as usize;
        if len > max {
            return None;
        }
        if len == 0 {
            return Some(());
        }
        std::str::from_utf8(self.take(len)?).ok().map(|_| ())
    }
}

#[derive(Debug, PartialEq, Eq, Clone)]
pub struct MetadataFacts {
    pub mint: Pubkey,
    pub token_standard: Option<u8>,
    pub collection: Option<(bool, Pubkey)>,
    pub has_collection_details: bool,
    pub has_programmable_config: bool,
    pub rule_set: Option<Pubkey>,
}

pub fn decode_metadata(data: &[u8]) -> Option<MetadataFacts> {
    let mut r = Reader::new(data);
    if r.u8()? != KEY_METADATA_V1 {
        return None;
    }
    r.take(32)?;
    let mint = r.pubkey()?;
    r.skip_string(MAX_NAME_LEN)?;
    r.skip_string(MAX_SYMBOL_LEN)?;
    r.skip_string(MAX_URI_LEN)?;
    r.take(2)?;
    if r.some()? {
        let count = r.u32()? as usize;
        if count > MAX_CREATORS {
            return None;
        }
        for _ in 0..count {
            r.take(32)?;
            r.flag()?;
            r.u8()?;
        }
    }
    r.flag()?;
    r.flag()?;
    if r.some()? {
        r.u8()?;
    }
    let token_standard = if r.some()? {
        let value = r.u8()?;
        if value > MAX_TOKEN_STANDARD {
            return None;
        }
        Some(value)
    } else {
        None
    };
    let collection = if r.some()? {
        let verified = r.flag()?;
        Some((verified, r.pubkey()?))
    } else {
        None
    };
    if r.some()? {
        let use_method = r.u8()?;
        if use_method > MAX_USE_METHOD {
            return None;
        }
        r.take(16)?;
    }
    let has_collection_details = r.some()?;
    if has_collection_details {
        let variant = r.u8()?;
        if variant > 1 {
            return None;
        }
        r.take(8)?;
    }
    let (has_programmable_config, rule_set) = if r.some()? {
        if r.u8()? != 0 {
            return None;
        }
        (true, if r.some()? { Some(r.pubkey()?) } else { None })
    } else {
        (false, None)
    };
    Some(MetadataFacts {
        mint,
        token_standard,
        collection,
        has_collection_details,
        has_programmable_config,
        rule_set,
    })
}

#[derive(Debug, PartialEq, Eq, Clone)]
pub struct RecordFacts {
    pub state: u8,
    pub rule_set_revision: Option<u64>,
    pub delegate: Option<Pubkey>,
    pub delegate_role: Option<u8>,
    pub locked_transfer: Option<Pubkey>,
}

/// Decodes a `TokenRecord`: 80 bytes, or 47 bytes in the older form without the locked-transfer field. The optional
/// revision comes before the optional delegate in both. `None` for any other length or an invalid tag.
pub fn decode_token_record(data: &[u8]) -> Option<RecordFacts> {
    if data.len() != TOKEN_RECORD_LEN && data.len() != TOKEN_RECORD_LEN_WITHOUT_LOCKED_TRANSFER {
        return None;
    }
    let mut r = Reader::new(data);
    if r.u8()? != KEY_TOKEN_RECORD {
        return None;
    }
    r.u8()?;
    let state = r.u8()?;
    if state > 2 {
        return None;
    }
    let rule_set_revision = if r.some()? { Some(r.u64()?) } else { None };
    let delegate = if r.some()? { Some(r.pubkey()?) } else { None };
    let delegate_role = if r.some()? {
        let role = r.u8()?;
        if role > 6 {
            return None;
        }
        Some(role)
    } else {
        None
    };
    let locked_transfer = if data.len() == TOKEN_RECORD_LEN && r.some()? {
        Some(r.pubkey()?)
    } else {
        None
    };
    Some(RecordFacts {
        state,
        rule_set_revision,
        delegate,
        delegate_role,
        locked_transfer,
    })
}

pub fn metadata_address(mint: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(
        &[b"metadata", TOKEN_METADATA.as_ref(), mint.as_ref()],
        &TOKEN_METADATA,
    )
    .0
}

pub fn edition_address(mint: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(
        &[
            b"metadata",
            TOKEN_METADATA.as_ref(),
            mint.as_ref(),
            b"edition",
        ],
        &TOKEN_METADATA,
    )
    .0
}

pub fn token_record_address(mint: &Pubkey, token: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(
        &[
            b"metadata",
            TOKEN_METADATA.as_ref(),
            mint.as_ref(),
            b"token_record",
            token.as_ref(),
        ],
        &TOKEN_METADATA,
    )
    .0
}

/// Reads a classic SPL `COption<Pubkey>` at `at`: a `u32` tag of 0 or 1, then the key.
pub(crate) fn coption(data: &[u8], at: usize) -> Option<Option<Pubkey>> {
    let key_start = at.checked_add(4)?;
    let key_end = at.checked_add(36)?;
    let tag = u32::from_le_bytes(data.get(at..key_start)?.try_into().ok()?);
    let key = Pubkey::new_from_array(data.get(key_start..key_end)?.try_into().ok()?);
    match tag {
        0 => Some(None),
        1 => Some(Some(key)),
        _ => None,
    }
}

pub fn verify_pnft(
    mint: &AccountInfo,
    metadata: &AccountInfo,
    edition: &AccountInfo,
) -> Result<MetadataFacts> {
    let wrong = || fail(KasorError::WrongPnftAccount);
    check_keys_eq!(*mint.owner, token::ID, KasorError::WrongPnftAccount);
    {
        let data = mint.try_borrow_data()?;
        if data.len() != MINT_LEN || data.get(45) != Some(&1) {
            return Err(wrong());
        }
        let supply_bytes: [u8; 8] = data
            .get(36..44)
            .and_then(|slice| slice.try_into().ok())
            .ok_or_else(wrong)?;
        let supply = u64::from_le_bytes(supply_bytes);
        if supply != 1 || data.get(44) != Some(&0) {
            return Err(wrong());
        }
        if coption(&data, 46).flatten() != Some(edition.key()) {
            return Err(wrong());
        }
    }
    check_keys_eq!(
        edition.key(),
        edition_address(&mint.key()),
        KasorError::WrongPnftAccount
    );
    check_keys_eq!(*edition.owner, TOKEN_METADATA, KasorError::WrongPnftAccount);
    if edition.try_borrow_data()?.first() != Some(&KEY_MASTER_EDITION_V2) {
        return Err(wrong());
    }
    verify_pnft_metadata(mint, metadata)
}

pub fn verify_pnft_metadata(mint: &AccountInfo, metadata: &AccountInfo) -> Result<MetadataFacts> {
    check_keys_eq!(
        metadata.key(),
        metadata_address(&mint.key()),
        KasorError::WrongPnftAccount
    );
    check_keys_eq!(
        *metadata.owner,
        TOKEN_METADATA,
        KasorError::WrongPnftAccount
    );
    let facts = decode_metadata(&metadata.try_borrow_data()?)
        .ok_or_else(|| fail(KasorError::WrongPnftAccount))?;
    check_keys_eq!(facts.mint, mint.key(), KasorError::WrongPnftAccount);
    check!(
        facts.token_standard == Some(TOKEN_STANDARD_PROGRAMMABLE_NFT),
        KasorError::NotAProgrammableNft
    );
    Ok(facts)
}

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum NamedRuleSet {
    None,
    Some(Pubkey),
    Unknown,
}

pub fn decode_named_rule_set(data: &[u8]) -> NamedRuleSet {
    named_rule_set_inner(data).unwrap_or(NamedRuleSet::Unknown)
}

fn named_rule_set_inner(data: &[u8]) -> Option<NamedRuleSet> {
    let mut r = Reader::new(data);
    if r.u8()? != KEY_METADATA_V1 {
        return None;
    }
    r.take(64)?;
    for _ in 0..3 {
        let len = r.u32()? as usize;
        r.take(len)?;
    }
    r.take(2)?;
    if r.some()? {
        let count = r.u32()? as usize;
        r.take(count.checked_mul(CREATOR_LEN)?)?;
    }
    r.take(2)?;
    if r.some()? {
        r.take(1)?;
    }
    if r.some()? && r.u8()? > MAX_TOKEN_STANDARD {
        return None;
    }
    if r.some()? {
        r.take(33)?;
    }
    if r.some()? {
        if r.u8()? > MAX_USE_METHOD {
            return None;
        }
        r.take(16)?;
    }
    if r.some()? {
        let variant = r.u8()?;
        if variant > 1 {
            return None;
        }
        r.take(8)?;
    }
    if !r.some()? {
        return Some(NamedRuleSet::None);
    }
    if r.u8()? != 0 {
        return None;
    }
    Some(if r.some()? {
        NamedRuleSet::Some(r.pubkey()?)
    } else {
        NamedRuleSet::None
    })
}

pub fn read_named_rule_set(mint: &AccountInfo, metadata: &AccountInfo) -> Result<NamedRuleSet> {
    check_keys_eq!(
        metadata.key(),
        metadata_address(&mint.key()),
        KasorError::WrongPnftAccount
    );
    check_keys_eq!(
        *metadata.owner,
        TOKEN_METADATA,
        KasorError::WrongPnftAccount
    );
    Ok(decode_named_rule_set(&metadata.try_borrow_data()?))
}

pub fn require_exit_rule_set(named: NamedRuleSet, passed: Option<&AccountInfo>) -> Result<()> {
    let passed = passed.map(|account| account.key());
    let ok = match named {
        NamedRuleSet::None => passed.is_none(),
        NamedRuleSet::Some(key) => passed == Some(key),
        NamedRuleSet::Unknown => true,
    };
    check!(ok, KasorError::RuleSetMismatch);
    Ok(())
}

pub fn require_collector_crypt_collection(facts: &MetadataFacts) -> Result<()> {
    check!(
        facts.collection == Some((true, COLLECTOR_CRYPT_PNFT_COLLECTION)),
        KasorError::PnftCollectionMismatch
    );
    Ok(())
}

pub fn require_allowed_rule_set(facts: &MetadataFacts) -> Result<()> {
    check!(
        facts.rule_set.is_none() || facts.rule_set == Some(FOUNDATION_RULE_SET),
        KasorError::RuleSetNotAllowed
    );
    Ok(())
}

pub fn require_rule_set_passed(facts: &MetadataFacts, passed: Option<&AccountInfo>) -> Result<()> {
    check!(
        passed.map(|account| account.key()) == facts.rule_set,
        KasorError::RuleSetMismatch
    );
    Ok(())
}

/// Token Metadata and the System program refuse any other payer, but only when something is debited and only after other
/// work is done.
pub fn require_plain_wallet(account: &AccountInfo) -> Result<()> {
    ensure(is_plain_wallet(account), KasorError::PayerNotPlainWallet)
}

fn is_plain_wallet(account: &AccountInfo) -> bool {
    account.is_signer
        && *account.owner == anchor_lang::system_program::ID
        && !account.executable
        && account.data_is_empty()
}

fn ensure(condition: bool, error: KasorError) -> Result<()> {
    if condition {
        Ok(())
    } else {
        Err(error.into())
    }
}

struct TokenFacts {
    mint: Pubkey,
    owner: Pubkey,
    amount: u64,
    has_delegate: bool,
    has_close_authority: bool,
}

fn read_token(account: &AccountInfo) -> Option<TokenFacts> {
    if *account.owner != token::ID {
        return None;
    }
    let data = account.try_borrow_data().ok()?;
    if data.len() != TOKEN_ACCOUNT_LEN || data.get(108) == Some(&0) {
        return None;
    }
    Some(TokenFacts {
        mint: Pubkey::new_from_array(data.get(0..32)?.try_into().ok()?),
        owner: Pubkey::new_from_array(data.get(32..64)?.try_into().ok()?),
        amount: u64::from_le_bytes(data.get(64..72)?.try_into().ok()?),
        has_delegate: coption(&data, 72)?.is_some(),
        has_close_authority: coption(&data, 129)?.is_some(),
    })
}

pub fn require_held_by(
    token: &AccountInfo,
    mint: &Pubkey,
    owner: &Pubkey,
    not_held: KasorError,
) -> Result<()> {
    check_keys_eq!(
        token.key(),
        get_associated_token_address(owner, mint),
        KasorError::WrongPnftAccount
    );
    let facts = read_token(token).ok_or_else(|| fail(not_held))?;
    ensure(
        facts.mint == *mint && facts.owner == *owner && facts.amount == 1,
        not_held,
    )?;
    check!(
        !facts.has_delegate && !facts.has_close_authority,
        KasorError::PnftEncumbered
    );
    Ok(())
}

pub fn require_clean_record(record: &AccountInfo, mint: &Pubkey, token: &Pubkey) -> Result<()> {
    check_keys_eq!(
        record.key(),
        token_record_address(mint, token),
        KasorError::WrongPnftAccount
    );
    check_keys_eq!(*record.owner, TOKEN_METADATA, KasorError::WrongPnftAccount);
    let facts = decode_token_record(&record.try_borrow_data()?)
        .ok_or_else(|| fail(KasorError::WrongPnftAccount))?;
    check!(is_clean_record(&facts), KasorError::PnftEncumbered);
    Ok(())
}

/// Unlocked, with no delegate address, no delegate role (Metaplex lets a `Sale` delegate role block a holder's transfer
/// even with no delegate address) and no locked transfer.
fn is_clean_record(facts: &RecordFacts) -> bool {
    facts.state == TOKEN_STATE_UNLOCKED
        && facts.delegate.is_none()
        && facts.delegate_role.is_none()
        && facts.locked_transfer.is_none()
}

pub fn require_usable_destination(
    token: &AccountInfo,
    record: &AccountInfo,
    mint: &Pubkey,
    owner: &Pubkey,
    wrong: KasorError,
) -> Result<()> {
    check_keys_eq!(
        token.key(),
        get_associated_token_address(owner, mint),
        wrong
    );
    check_keys_eq!(
        record.key(),
        token_record_address(mint, &token.key()),
        wrong
    );
    if token.data_is_empty() && *token.owner == anchor_lang::system_program::ID {
        ensure(
            record.data_is_empty() && *record.owner == anchor_lang::system_program::ID,
            wrong,
        )?;
        return Ok(());
    }
    let facts = read_token(token).ok_or_else(|| fail(wrong))?;
    ensure(
        facts.mint == *mint
            && facts.owner == *owner
            && !facts.has_delegate
            && !facts.has_close_authority,
        wrong,
    )?;
    if !record.data_is_empty() {
        check_keys_eq!(*record.owner, TOKEN_METADATA, wrong);
        let record_facts =
            decode_token_record(&record.try_borrow_data()?).ok_or_else(|| fail(wrong))?;
        ensure(is_clean_record(&record_facts), wrong)?;
    }
    Ok(())
}

pub struct TransferV1<'a, 'info> {
    pub token: &'a AccountInfo<'info>,
    pub token_owner: &'a AccountInfo<'info>,
    pub destination_token: &'a AccountInfo<'info>,
    pub destination_owner: &'a AccountInfo<'info>,
    pub mint: &'a AccountInfo<'info>,
    pub metadata: &'a AccountInfo<'info>,
    pub edition: &'a AccountInfo<'info>,
    pub owner_record: &'a AccountInfo<'info>,
    pub destination_record: &'a AccountInfo<'info>,
    pub authority: &'a AccountInfo<'info>,
    pub payer: &'a AccountInfo<'info>,
    pub system_program: &'a AccountInfo<'info>,
    pub sysvar_instructions: &'a AccountInfo<'info>,
    pub token_program: &'a AccountInfo<'info>,
    pub associated_token_program: &'a AccountInfo<'info>,
    pub auth_rules_program: &'a AccountInfo<'info>,
    pub token_metadata_program: &'a AccountInfo<'info>,
    pub rule_set: Option<&'a AccountInfo<'info>>,
}

pub struct TransferV1Keys {
    pub token: Pubkey,
    pub token_owner: Pubkey,
    pub destination_token: Pubkey,
    pub destination_owner: Pubkey,
    pub mint: Pubkey,
    pub metadata: Pubkey,
    pub edition: Pubkey,
    pub owner_record: Pubkey,
    pub destination_record: Pubkey,
    pub authority: Pubkey,
    pub payer: Pubkey,
    pub system_program: Pubkey,
    pub sysvar_instructions: Pubkey,
    pub token_program: Pubkey,
    pub associated_token_program: Pubkey,
    pub auth_rules_program: Pubkey,
    pub rule_set: Option<Pubkey>,
}

/// Token Metadata's `TransferV1` of one token, as Metaplex's published builder writes it: 17 accounts in its order, the
/// data `49, 0`, the amount as a little-endian `u64`, then `0` for no authorization data. Only the authority and the payer
/// sign. An absent rule set is passed as Token Metadata's own address, in both the rule set and Auth Rules slots.
pub fn transfer_v1_instruction(k: &TransferV1Keys) -> Instruction {
    let (rules_program, rules) = match k.rule_set {
        Some(rule_set) => (k.auth_rules_program, rule_set),
        None => (TOKEN_METADATA, TOKEN_METADATA),
    };
    let meta = |pubkey: Pubkey, writable: bool, signer: bool| AccountMeta {
        pubkey,
        is_signer: signer,
        is_writable: writable,
    };
    let mut data = vec![49u8, 0];
    data.extend_from_slice(&1u64.to_le_bytes());
    data.push(0);
    Instruction {
        program_id: TOKEN_METADATA,
        accounts: vec![
            meta(k.token, true, false),
            meta(k.token_owner, false, false),
            meta(k.destination_token, true, false),
            meta(k.destination_owner, false, false),
            meta(k.mint, false, false),
            meta(k.metadata, true, false),
            meta(k.edition, false, false),
            meta(k.owner_record, true, false),
            meta(k.destination_record, true, false),
            meta(k.authority, false, true),
            meta(k.payer, true, true),
            meta(k.system_program, false, false),
            meta(k.sysvar_instructions, false, false),
            meta(k.token_program, false, false),
            meta(k.associated_token_program, false, false),
            meta(rules_program, false, false),
            meta(rules, false, false),
        ],
        data,
    }
}

impl<'a, 'info> TransferV1<'a, 'info> {
    pub fn invoke(&self, signer_seeds: &[&[&[u8]]]) -> Result<()> {
        let absent = self.token_metadata_program;
        let (rules_program, rules) = match self.rule_set {
            Some(rule_set) => (self.auth_rules_program, rule_set),
            None => (absent, absent),
        };
        let instruction = transfer_v1_instruction(&TransferV1Keys {
            token: self.token.key(),
            token_owner: self.token_owner.key(),
            destination_token: self.destination_token.key(),
            destination_owner: self.destination_owner.key(),
            mint: self.mint.key(),
            metadata: self.metadata.key(),
            edition: self.edition.key(),
            owner_record: self.owner_record.key(),
            destination_record: self.destination_record.key(),
            authority: self.authority.key(),
            payer: self.payer.key(),
            system_program: self.system_program.key(),
            sysvar_instructions: self.sysvar_instructions.key(),
            token_program: self.token_program.key(),
            associated_token_program: self.associated_token_program.key(),
            auth_rules_program: self.auth_rules_program.key(),
            rule_set: self.rule_set.map(|rule_set| rule_set.key()),
        });
        let infos: Vec<AccountInfo<'info>> = [
            self.token,
            self.token_owner,
            self.destination_token,
            self.destination_owner,
            self.mint,
            self.metadata,
            self.edition,
            self.owner_record,
            self.destination_record,
            self.authority,
            self.payer,
            self.system_program,
            self.sysvar_instructions,
            self.token_program,
            self.associated_token_program,
            rules_program,
            rules,
            self.token_metadata_program,
        ]
        .iter()
        .map(|info| (*info).clone())
        .collect();
        invoke_signed(&instruction, &infos, signer_seeds)?;
        Ok(())
    }
}

pub fn close_custody_token<'info>(
    token_program: &AccountInfo<'info>,
    custody_token: &AccountInfo<'info>,
    destination: &AccountInfo<'info>,
    custody: &AccountInfo<'info>,
    seeds: &[&[u8]],
) -> Result<()> {
    tokens::close_account(CpiContext::new_with_signer(
        token_program.clone(),
        CloseAccount {
            account: custody_token.clone(),
            destination: destination.clone(),
            authority: custody.clone(),
        },
        &[seeds],
    ))
}

pub fn latest_rule_set_revision(data: &[u8]) -> std::result::Result<u64, &'static str> {
    if data.len() < 9 || data.first() != Some(&1) {
        return Err("not a rule set account: wrong key or too short");
    }
    let map_bytes: [u8; 8] = data
        .get(1..9)
        .and_then(|slice| slice.try_into().ok())
        .ok_or("not a rule set account: wrong key or too short")?;
    let map = usize::try_from(u64::from_le_bytes(map_bytes))
        .map_err(|_| "the revision map is past the end of the account")?;
    let map_data = data
        .get(map..)
        .ok_or("the revision map is past the end of the account")?;
    if map_data.len() < 5 || map_data.first() != Some(&1) {
        return Err("the revision map has the wrong key or is cut short");
    }
    let count_bytes: [u8; 4] = map_data
        .get(1..5)
        .and_then(|slice| slice.try_into().ok())
        .ok_or("the revision map has the wrong key or is cut short")?;
    let count_u32 = u32::from_le_bytes(count_bytes);
    let count = count_u32 as usize;
    let expected_len = count.checked_mul(8).and_then(|bytes| bytes.checked_add(5));
    if count == 0 || expected_len != Some(map_data.len()) {
        return Err("the revision map's length does not match its count");
    }
    let entries = map_data
        .get(5..)
        .ok_or("the revision map's length does not match its count")?;
    let mut last = None;
    for (i, chunk) in entries.chunks_exact(8).enumerate() {
        let at_bytes: [u8; 8] = chunk
            .try_into()
            .map_err(|_| "the revision map's length does not match its count")?;
        let at = usize::try_from(u64::from_le_bytes(at_bytes))
            .map_err(|_| "the revision offsets are not ascending inside the account")?;
        if at < 9 || at >= map || last.is_some_and(|l| at <= l) {
            return Err("the revision offsets are not ascending inside the account");
        }
        if i == 0 && at != 9 {
            return Err("the first revision does not start at byte 9");
        }
        last = Some(at);
    }
    u64::from(count_u32)
        .checked_sub(1)
        .ok_or("the revision map's length does not match its count")
}

#[cfg(kani)]
mod kani_proofs {
    use super::*;

    #[kani::proof]
    #[kani::unwind(10)]
    fn proof_latest_rule_set_revision_no_panic() {
        let buf: [u8; 64] = kani::any();
        let len: usize = kani::any();
        kani::assume(len <= buf.len());
        let slice = &buf[..len];
        if let Ok(rev) = latest_rule_set_revision(slice) {
            assert!(len >= 22);
            assert!(rev < (len as u64) / 8);
        }
    }

    #[kani::proof]
    fn proof_coption_no_panic() {
        let buf: [u8; 64] = kani::any();
        let len: usize = kani::any();
        kani::assume(len <= buf.len());
        let at: usize = kani::any();
        let slice = &buf[..len];
        if let Some(opt) = coption(slice, at) {
            assert!(at <= len - 36);
            let tag = u32::from_le_bytes([slice[at], slice[at + 1], slice[at + 2], slice[at + 3]]);
            assert!(tag == 0 || tag == 1);
            assert_eq!(opt.is_some(), tag == 1);
        }
    }

    #[kani::proof]
    fn proof_decode_token_record_no_panic() {
        let buf: [u8; 84] = kani::any();
        let len: usize = kani::any();
        kani::assume(len <= buf.len());
        let slice = &buf[..len];
        if let Some(facts) = decode_token_record(slice) {
            assert!(len == TOKEN_RECORD_LEN || len == TOKEN_RECORD_LEN_WITHOUT_LOCKED_TRANSFER);
            assert!(facts.state <= 2);
            assert!(facts.delegate_role.is_none_or(|r| r <= 6));
            if len == TOKEN_RECORD_LEN_WITHOUT_LOCKED_TRANSFER {
                assert!(facts.locked_transfer.is_none());
            }
        }
    }

    #[kani::proof]
    #[kani::unwind(5)]
    fn proof_decode_named_rule_set_no_panic() {
        let buf: [u8; 160] = kani::any();
        let len: usize = kani::any();
        kani::assume(len <= buf.len());
        let _ = decode_named_rule_set(&buf[..len]);
    }

    #[kani::proof]
    #[kani::unwind(6)]
    fn proof_reader_skip_string_no_panic() {
        let buf: [u8; 8] = kani::any();
        let len: usize = kani::any();
        kani::assume(len <= buf.len());
        let max: usize = kani::any();
        kani::assume(max <= 4);
        let mut r = Reader::new(&buf[..len]);
        let _ = r.skip_string(max);
    }

    #[kani::proof]
    #[kani::unwind(3)]
    fn proof_decode_metadata_no_panic() {
        let mut buf: [u8; 136] = kani::any();
        buf[65..77].copy_from_slice(&[0u8; 12]);
        let creators: u32 = kani::any();
        kani::assume(creators <= 1);
        buf[80..84].copy_from_slice(&creators.to_le_bytes());
        let len: usize = kani::any();
        kani::assume(len <= buf.len());
        let slice = &buf[..len];
        if let Some(facts) = decode_metadata(slice) {
            assert!(facts.token_standard.is_none_or(|s| s <= MAX_TOKEN_STANDARD));
            if !facts.has_programmable_config {
                assert!(facts.rule_set.is_none());
            }
        }
    }

    #[kani::proof]
    fn proof_read_token_no_panic() {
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
        if read_token(&info).is_some() {
            assert_eq!(len, TOKEN_ACCOUNT_LEN);
        }
    }
}
