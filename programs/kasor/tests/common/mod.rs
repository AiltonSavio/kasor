#![allow(dead_code)]

mod card;
mod cm;
mod cnft;
mod compressed;
mod flow;
mod legacy;
mod pnft;
pub mod split;
mod svm;
#[allow(unused_imports)]
pub use card::*;
#[allow(unused_imports)]
pub use cm::*;
#[allow(unused_imports)]
pub use cnft::*;
#[allow(unused_imports)]
pub use compressed::*;
#[allow(unused_imports)]
pub use flow::*;
#[allow(unused_imports)]
pub use legacy::*;
#[allow(unused_imports)]
pub use pnft::*;
pub use svm::{Call, Svm};

use anchor_lang::prelude::Pubkey;
use solana_sdk::{
    account::Account,
    bpf_loader_upgradeable,
    clock::Clock,
    hash::hashv,
    instruction::{AccountMeta, Instruction},
    signature::{Keypair, Signer},
    system_program,
    transaction::Transaction,
};
use std::{path::PathBuf, str::FromStr};

pub const CC_PROGRAM: &str = "CcBuyM7sDhedBGLZxivBvgZVdqzrQAG66KYHgnTTEpLF";
pub const CORE_PROGRAM: &str = "CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d";
pub const POLICY: &str = "6UjEiB4XzrFmxxfzchy95Vygaeo11uvstBYJTqDTbHjq";
pub const COLLECTION: &str = "CCryptUfeFSZ3Fgc9FLeKrhLVAP67FSqi1GuVoj9CRac";
pub const CARD: &str = "G4ZGEWM4VQHczEQ6Ce3QMVvvUW6maED16nLjCct4E5vD";
pub const LANE_TREASURY: &str = "9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq";
pub const USDC_MINT: &str = "Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr";
pub const RENT_VAULT: &str = "HypwMQDGznHy2h3mTwkTAViCnT11TxAFti1dpWeV4Vyk";
pub const MEMO_PROGRAM: &str = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
pub const DESTINATION_OWNER: &str = "Lowovruwau5pKnA7yhGj3JiE5moXTsn7mGG6dU53S2z";
pub const ED25519_PROGRAM: &str = "Ed25519SigVerify111111111111111111111111111";
pub const SIGNER_OFFSET: usize = 72;
pub const NOW: i64 = 1_795_000_000;

fn built_program(name: &str) -> Vec<u8> {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../target/deploy")
        .join(format!("{name}.so"));
    std::fs::read(&path)
        .unwrap_or_else(|_| panic!("run ./scripts/build.sh first: {}", path.display()))
}

/// Collector Crypt's deployed program. It is theirs, so it is downloaded and not kept in the repository.
fn cc_buyback() -> Vec<u8> {
    let path =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../target/fixtures/cc_buyback.so");
    std::fs::read(&path).unwrap_or_else(|_| {
        panic!(
            "run ./scripts/fetch-cc-buyback.py first: {}",
            path.display()
        )
    })
}

/// The same instruction, sent through the relay so the program receives it by CPI.
pub fn through_relay(relay: &Pubkey, ix: Instruction) -> Instruction {
    let mut accounts = vec![AccountMeta::new_readonly(ix.program_id, false)];
    accounts.extend(ix.accounts);
    Instruction {
        program_id: *relay,
        accounts,
        data: ix.data,
    }
}

pub fn program_data_address() -> Pubkey {
    Pubkey::find_program_address(&[kasor::ID.as_ref()], &bpf_loader_upgradeable::id()).0
}

pub fn pk(s: &str) -> Pubkey {
    Pubkey::from_str(s).unwrap()
}

pub fn fixtures_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures")
}

pub fn read_account(name: &str) -> Account {
    let path = fixtures_dir().join("accounts").join(format!("{name}.json"));
    let json: serde_json::Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
    let account = &json["account"];
    Account {
        lamports: account["lamports"].as_u64().unwrap(),
        data: base64_decode(account["data"][0].as_str().unwrap()),
        owner: pk(account["owner"].as_str().unwrap()),
        executable: false,
        rent_epoch: 0,
    }
}

fn base64_decode(s: &str) -> Vec<u8> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    STANDARD.decode(s).unwrap()
}

pub struct Quote {
    pub price: u64,
    pub quote_id: u64,
    pub expires_at: i64,
    pub memo: String,
    pub digest: [u8; 32],
    pub marker: Pubkey,
    pub ed25519_ix: Instruction,
}

pub struct Harness {
    pub svm: Svm,
    pub quote_signer: Keypair,
    pub refused_calls: Vec<Call>,
    /// The calls the programs of the last landed transaction made, in order.
    pub landed_calls: Vec<Call>,
    held_blockhash: bool,
}

impl Harness {
    pub fn new() -> Self {
        let mut svm = Svm::new();
        let mut clock = svm.get_sysvar::<Clock>();
        clock.unix_timestamp = NOW;
        svm.set_sysvar(&clock);
        svm.add_program(pk(CC_PROGRAM), &cc_buyback());
        svm.add_program(
            pk(CORE_PROGRAM),
            &std::fs::read(fixtures_dir().join("programs/mpl_core.so")).unwrap(),
        );
        let quote_signer = Keypair::new();
        let mut policy = read_account("policy");
        policy.data[SIGNER_OFFSET..SIGNER_OFFSET + 32]
            .copy_from_slice(&quote_signer.pubkey().to_bytes());
        svm.set_account(pk(POLICY), policy).unwrap();
        for (address, file) in [
            (COLLECTION, "collection"),
            (LANE_TREASURY, "lane_treasury"),
            (USDC_MINT, "usdc_mint"),
            (RENT_VAULT, "rent_vault"),
        ] {
            svm.set_account(pk(address), read_account(file)).unwrap();
        }
        Self {
            svm,
            quote_signer,
            refused_calls: Vec::new(),
            landed_calls: Vec::new(),
            held_blockhash: false,
        }
    }

    pub fn with_kasor(upgrade_authority: &Pubkey) -> Self {
        let mut h = Self::new();
        let bytes = built_program("kasor");
        h.svm.add_program(kasor::ID, &bytes);
        h.make_upgradeable(&bytes, upgrade_authority);
        h
    }

    fn make_upgradeable(&mut self, elf: &[u8], upgrade_authority: &Pubkey) {
        let loader = bpf_loader_upgradeable::id();
        let program_data = program_data_address();
        let mut program = vec![2, 0, 0, 0];
        program.extend_from_slice(program_data.as_ref());
        let mut data = vec![3, 0, 0, 0];
        data.extend_from_slice(&0u64.to_le_bytes());
        data.push(1);
        data.extend_from_slice(upgrade_authority.as_ref());
        data.extend_from_slice(elf);
        let account = |data: Vec<u8>, executable| Account {
            lamports: 1_000_000_000,
            data,
            owner: loader,
            executable,
            rent_epoch: 0,
        };
        self.svm
            .set_account(program_data, account(data, false))
            .unwrap();
        self.svm
            .set_account(kasor::ID, account(program, true))
            .unwrap();
    }

    pub fn use_stub_cc(&mut self) {
        self.svm
            .add_program(pk(CC_PROGRAM), &built_program("cc_stub"));
    }

    /// Loads `programs/cpi_relay` at a fresh address and returns it.
    pub fn add_cpi_relay(&mut self) -> Pubkey {
        let id = Pubkey::new_unique();
        self.svm.add_program(id, &built_program("cpi_relay"));
        id
    }

    pub fn fund(&mut self, who: &Pubkey, lamports: u64) {
        self.svm.airdrop(who, lamports).unwrap();
    }

    pub fn place_card(&mut self, owner: &Pubkey) {
        let mut card = read_account("card");
        card.data[1..33].copy_from_slice(&owner.to_bytes());
        self.svm.set_account(pk(CARD), card).unwrap();
    }

    pub fn place_fixture_card(&mut self, name: &str, owner: &Pubkey) -> Pubkey {
        let path = fixtures_dir().join("accounts").join(format!("{name}.json"));
        let json: serde_json::Value =
            serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
        let address = pk(json["pubkey"].as_str().unwrap());
        let mut card = read_account(name);
        card.data[1..33].copy_from_slice(&owner.to_bytes());
        self.svm.set_account(address, card).unwrap();
        address
    }

    pub fn patch(&mut self, address: &Pubkey, change: impl FnOnce(&mut Vec<u8>)) {
        let mut account = self.svm.get_account(address).unwrap();
        change(&mut account.data);
        self.svm.set_account(*address, account).unwrap();
    }

    pub fn copy_card_to(&mut self, from: &Pubkey, to: Pubkey, owner: &Pubkey) {
        let mut account = self.svm.get_account(from).unwrap();
        account.data[1..33].copy_from_slice(&owner.to_bytes());
        self.svm.set_account(to, account).unwrap();
    }

    pub fn truncate(&mut self, address: &Pubkey, len: usize) {
        self.patch(address, |data| data.truncate(len));
    }

    pub fn card_owner_of(&self, address: &Pubkey) -> Pubkey {
        let data = self.svm.get_account(address).unwrap().data;
        Pubkey::new_from_array(data[1..33].try_into().unwrap())
    }

    pub fn card_owner(&self) -> Pubkey {
        let data = self.svm.get_account(&pk(CARD)).unwrap().data;
        Pubkey::new_from_array(data[1..33].try_into().unwrap())
    }

    pub fn set_token_amount(&mut self, token: &Pubkey, amount: u64) {
        self.patch(token, |data| {
            data[64..72].copy_from_slice(&amount.to_le_bytes())
        });
    }

    pub fn token_balance_or_zero(&self, token: &Pubkey) -> u64 {
        match self.svm.get_account(token) {
            Some(account) if account.data.len() == 165 => {
                u64::from_le_bytes(account.data[64..72].try_into().unwrap())
            }
            _ => 0,
        }
    }

    pub fn freeze_token(&mut self, token: &Pubkey) {
        self.patch(token, |data| data[108] = 2);
    }

    pub fn set_token_owner(&mut self, token: &Pubkey, owner: &Pubkey) {
        self.patch(token, |data| data[32..64].copy_from_slice(owner.as_ref()));
    }

    pub fn close_token(&mut self, token: &Pubkey) {
        self.svm
            .set_account(*token, solana_sdk::account::Account::default())
            .unwrap();
    }

    pub fn token_balance(&self, token_account: &Pubkey) -> u64 {
        let data = self.svm.get_account(token_account).unwrap().data;
        u64::from_le_bytes(data[64..72].try_into().unwrap())
    }

    pub fn sign_quote(&self, seller: &Pubkey, price: u64, quote_id: u64) -> Quote {
        self.sign_quote_for(seller, &pk(CARD), price, quote_id)
    }

    pub fn sign_quote_for(
        &self,
        seller: &Pubkey,
        card: &Pubkey,
        price: u64,
        quote_id: u64,
    ) -> Quote {
        let expires_at = NOW + 600;
        let memo = format!("harness-{quote_id}:buyback");
        let digest = quote_digest(
            seller,
            card,
            &pk(DESTINATION_OWNER),
            price,
            expires_at,
            quote_id,
            &memo,
        );
        let marker = Pubkey::find_program_address(&[b"quote", &digest], &pk(CC_PROGRAM)).0;
        let signature = self.quote_signer.sign_message(&digest);
        Quote {
            price,
            quote_id,
            expires_at,
            memo,
            digest,
            marker,
            ed25519_ix: ed25519_instruction(
                &self.quote_signer.pubkey(),
                signature.as_ref(),
                &digest,
            ),
        }
    }

    pub fn set_time(&mut self, unix_timestamp: i64) {
        let mut clock = self.svm.get_sysvar::<Clock>();
        clock.unix_timestamp = unix_timestamp;
        self.svm.set_sysvar(&clock);
    }

    pub fn send(
        &mut self,
        payer: &Keypair,
        extra: &[&Keypair],
        ixs: &[Instruction],
    ) -> Result<(), String> {
        self.send_logs(payer, extra, ixs).map(|_| ())
    }

    pub fn sign_for_later(
        &mut self,
        payer: &Keypair,
        extra: &[&Keypair],
        ixs: &[Instruction],
    ) -> Transaction {
        self.held_blockhash = true;
        self.sign(payer, extra, ixs)
    }

    fn sign(&self, payer: &Keypair, extra: &[&Keypair], ixs: &[Instruction]) -> Transaction {
        let mut signers: Vec<&Keypair> = vec![payer];
        signers.extend_from_slice(extra);
        Transaction::new_signed_with_payer(
            ixs,
            Some(&payer.pubkey()),
            &signers,
            self.svm.latest_blockhash(),
        )
    }

    /// Whether these instructions would land now; nothing changes.
    pub fn simulates(&self, payer: &Keypair, extra: &[&Keypair], ixs: &[Instruction]) -> bool {
        self.svm.simulates(self.sign(payer, extra, ixs))
    }

    pub fn send_signed(&mut self, tx: Transaction) -> Result<Vec<String>, String> {
        self.held_blockhash = false;
        self.land(tx)
    }

    fn land(&mut self, tx: Transaction) -> Result<Vec<String>, String> {
        let result = self.svm.send_transaction(tx);
        if !self.held_blockhash {
            self.svm.expire_blockhash();
        }
        if std::env::var_os("CU_REPORT").is_some() {
            if let Ok(landed) = &result {
                report_cu(&landed.logs);
            }
        }
        match result {
            Ok(landed) => {
                self.landed_calls = landed.calls;
                Ok(landed.logs)
            }
            Err(e) => {
                let error = format!("{:?}\n{}", e.err, e.meta.logs.join("\n"));
                self.refused_calls = e.meta.calls;
                Err(error)
            }
        }
    }

    pub fn send_logs(
        &mut self,
        payer: &Keypair,
        extra: &[&Keypair],
        ixs: &[Instruction],
    ) -> Result<Vec<String>, String> {
        let tx = self.sign(payer, extra, ixs);
        self.land(tx)
    }
}

pub fn event_data(logs: &[String], name: &str) -> Option<Vec<u8>> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let discriminator = &hashv(&[format!("event:{name}").as_bytes()]).to_bytes()[..8];
    logs.iter()
        .filter_map(|line| line.strip_prefix("Program data: "))
        .filter_map(|data| STANDARD.decode(data).ok())
        .find(|bytes| bytes.starts_with(discriminator))
        .map(|bytes| bytes[8..].to_vec())
}

pub fn quote_digest(
    seller: &Pubkey,
    asset: &Pubkey,
    destination: &Pubkey,
    price: u64,
    expires_at: i64,
    quote_id: u64,
    memo: &str,
) -> [u8; 32] {
    quote_digest_for(
        &pk(CC_PROGRAM),
        &pk(USDC_MINT),
        seller,
        asset,
        destination,
        price,
        expires_at,
        quote_id,
        memo,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn quote_digest_for(
    cc_program: &Pubkey,
    mint: &Pubkey,
    seller: &Pubkey,
    asset: &Pubkey,
    destination: &Pubkey,
    price: u64,
    expires_at: i64,
    quote_id: u64,
    memo: &str,
) -> [u8; 32] {
    hashv(&[
        b"cc-buyback-quote-v2",
        cc_program.as_ref(),
        seller.as_ref(),
        asset.as_ref(),
        destination.as_ref(),
        mint.as_ref(),
        &price.to_le_bytes(),
        &expires_at.to_le_bytes(),
        &quote_id.to_le_bytes(),
        memo.as_bytes(),
    ])
    .to_bytes()
}

pub fn ed25519_instruction(signer: &Pubkey, signature: &[u8], message: &[u8; 32]) -> Instruction {
    let mut data = vec![1u8, 0];
    for field in [48u16, u16::MAX, 16, u16::MAX, 112, 32, u16::MAX] {
        data.extend_from_slice(&field.to_le_bytes());
    }
    data.extend_from_slice(&signer.to_bytes());
    data.extend_from_slice(signature);
    data.extend_from_slice(message);
    Instruction {
        program_id: pk(ED25519_PROGRAM),
        accounts: vec![],
        data,
    }
}

pub fn core_transfer(
    asset: &Pubkey,
    payer: &Pubkey,
    authority: &Pubkey,
    new_owner: &Pubkey,
) -> Instruction {
    let core = pk(CORE_PROGRAM);
    Instruction {
        program_id: core,
        accounts: vec![
            AccountMeta::new(*asset, false),
            AccountMeta::new_readonly(pk(COLLECTION), false),
            AccountMeta::new(*payer, true),
            AccountMeta::new_readonly(*authority, true),
            AccountMeta::new_readonly(*new_owner, false),
            AccountMeta::new_readonly(system_program::id(), false),
            AccountMeta::new_readonly(core, false),
        ],
        data: vec![14, 0],
    }
}

pub fn authorize_and_pay(quote: &Quote, seller: &Pubkey, seller_token: &Pubkey) -> Instruction {
    let mut data = vec![196, 1, 233, 204, 98, 232, 22, 54];
    data.extend_from_slice(&quote.price.to_le_bytes());
    data.extend_from_slice(&quote.quote_id.to_le_bytes());
    data.extend_from_slice(&quote.expires_at.to_le_bytes());
    data.extend_from_slice(&(quote.memo.len() as u32).to_le_bytes());
    data.extend_from_slice(quote.memo.as_bytes());
    Instruction {
        program_id: pk(CC_PROGRAM),
        accounts: vec![
            AccountMeta::new_readonly(pk(POLICY), false),
            AccountMeta::new_readonly(*seller, true),
            AccountMeta::new_readonly(pk(CARD), false),
            AccountMeta::new_readonly(pk(DESTINATION_OWNER), false),
            AccountMeta::new(pk(LANE_TREASURY), false),
            AccountMeta::new(*seller_token, false),
            AccountMeta::new_readonly(pk(USDC_MINT), false),
            AccountMeta::new_readonly(anchor_lang::solana_program::sysvar::instructions::ID, false),
            AccountMeta::new(quote.marker, false),
            AccountMeta::new(pk(RENT_VAULT), false),
            AccountMeta::new_readonly(system_program::id(), false),
            AccountMeta::new_readonly(anchor_spl::token::ID, false),
            AccountMeta::new_readonly(pk(MEMO_PROGRAM), false),
        ],
        data,
    }
}

pub fn set_token_account(
    svm: &mut Svm,
    address: &Pubkey,
    mint: &Pubkey,
    owner: &Pubkey,
    amount: u64,
) {
    let mut data = vec![0u8; 165];
    data[0..32].copy_from_slice(&mint.to_bytes());
    data[32..64].copy_from_slice(&owner.to_bytes());
    data[64..72].copy_from_slice(&amount.to_le_bytes());
    data[108] = 1;
    let lamports = svm.minimum_balance_for_rent_exemption(data.len());
    svm.set_account(
        *address,
        Account {
            lamports,
            data,
            owner: anchor_spl::token::ID,
            executable: false,
            rent_epoch: 0,
        },
    )
    .unwrap();
}

pub fn program_cu(logs: &[String]) -> u64 {
    logs.iter()
        .filter(|l| l.starts_with(&format!("Program {} consumed", kasor::ID)))
        .filter_map(|l| l.split("consumed ").nth(1)?.split(' ').next()?.parse().ok())
        .next_back()
        .expect("a compute unit line from kasor")
}

fn report_cu(logs: &[String]) {
    let (invoked, consumed) = (
        format!("Program {} invoke [1]", kasor::ID),
        format!("Program {} consumed ", kasor::ID),
    );
    let mut lines = logs.iter().peekable();
    while let Some(line) = lines.next() {
        if *line != invoked {
            continue;
        }
        // Anchor logs the instruction's name first; kasor's top-level call ends at its first `consumed` line,
        // the calls it makes into other programs having ended before it.
        let name = lines
            .peek()
            .and_then(|l| l.strip_prefix("Program log: Instruction: "))
            .unwrap_or("?");
        if let Some(units) = lines.find_map(|l| l.strip_prefix(consumed.as_str())) {
            println!(
                "CU_REPORT {name} {}",
                units.split(' ').next().unwrap_or("?")
            );
        }
    }
}

pub fn fixed_player() -> Keypair {
    solana_sdk::signer::keypair::keypair_from_seed(&[7u8; 32]).unwrap()
}
