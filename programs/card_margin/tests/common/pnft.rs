//! Shared fixtures and instruction builders for the pNFT tests. The builders write the instructions' bytes and account
//! lists by hand, from the interface in `audit/pnft-interface-reconciled.md`, so they do not depend on the program's
//! generated types: a test fails because the program is wrong, not because it could not be built.
//!
//! The real Token Metadata and Auth Rules binaries of one cluster are loaded (`PNFT_CLUSTER=mainnet` switches both and the
//! rule set; devnet by default), with the real `cc_buyback` the other tests use.
use super::*;
use solana_sdk::{
    account::Account,
    hash::hashv,
    instruction::{AccountMeta, Instruction},
    pubkey::Pubkey,
    signature::{Keypair, Signer},
    system_program,
};

pub const TOKEN_METADATA: &str = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";
pub const AUTH_RULES: &str = "auth9SigNpDKz4sJJ1DfCTuZrZNSAgh9sFD3rboVmgg";
pub const ATA_PROGRAM: &str = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
pub const SYSVAR_INSTRUCTIONS: &str = "Sysvar1nstructions1111111111111111111111111";
/// The Metaplex Foundation Rule Set, the same address on both clusters.
pub const FOUNDATION_RULE_SET: &str = "eBJLFYPxJmMGKuFwpDWkzxZeUrad92kZRC5BJLpzyT9";
/// Collector Crypt's pNFT collection, the same address on both clusters.
pub const PNFT_COLLECTION: &str = "CCryptWBYktukHDQ2vHGtVcmtjXxYzvw8XNVY64YN2Yf";
pub const POLICY_RENT_DESTINATION_AT: usize = 1676;
pub const POLICY_OTHER_KEY_AT: usize = 104;
/// What an account created now costs, in lamports: (data + 128 bytes) at mainnet's 5,080 lamports a byte (SIMD-0437's
/// current step), a 165-byte token account and an 80-byte TokenRecord. `harness.rs` checks them against the VM.
pub const TOKEN_ACCOUNT_RENT: u64 = 1_488_440;
pub const NEW_RECORD_RENT: u64 = 1_056_640;
/// What the fixture's TokenRecord holds: it was created on devnet at the old 6,960 lamports a byte.
pub const SOURCE_RECORD_RENT: u64 = 1_447_680;
/// One signature, as the harness charges it.
pub const SIGNATURE_FEE: u64 = 5_000;
pub const STANDARD_PNFT: u8 = 1;

pub fn tm() -> Pubkey {
    pk(TOKEN_METADATA)
}

pub fn cluster() -> String {
    std::env::var("PNFT_CLUSTER").unwrap_or_else(|_| "devnet".to_string())
}

fn so(name: &str) -> Vec<u8> {
    let path = fixtures_dir()
        .join("pnft")
        .join(format!("{name}.{}.so", cluster()));
    std::fs::read(&path).unwrap_or_else(|_| panic!("fixture {} is missing", path.display()))
}

/// One of the flat JSON account files in `fixtures/pnft/`: `pubkey`, `owner`, `lamports`, base64 `data`.
pub fn pnft_account(file: &str) -> (Pubkey, Account) {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let path = fixtures_dir().join("pnft").join(format!("{file}.json"));
    let json: serde_json::Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    (
        pk(json["pubkey"].as_str().unwrap()),
        Account {
            lamports: json["lamports"].as_u64().unwrap(),
            data: STANDARD.decode(json["data"].as_str().unwrap()).unwrap(),
            owner: pk(json["owner"].as_str().unwrap()),
            executable: false,
            rent_epoch: 0,
        },
    )
}

pub fn ata(owner: &Pubkey, mint: &Pubkey) -> Pubkey {
    anchor_spl::associated_token::get_associated_token_address(owner, mint)
}

pub fn token_record(mint: &Pubkey, token: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(
        &[
            b"metadata",
            tm().as_ref(),
            mint.as_ref(),
            b"token_record",
            token.as_ref(),
        ],
        &tm(),
    )
    .0
}

pub fn lamports_of(h: &Harness, key: &Pubkey) -> u64 {
    h.svm.get_account(key).map_or(0, |a| a.lamports)
}

pub fn exists(h: &Harness, key: &Pubkey) -> bool {
    h.svm.get_account(key).is_some_and(|a| a.lamports > 0)
}

/// Where the Metadata's fields start, found by walking them as Metaplex lays them out. Each offset is that of the field's
/// option tag; a rule set's key follows its tag by two bytes (the tag, then the `V1` variant byte come first).
pub struct MetadataOffsets {
    pub edition_nonce: usize,
    pub token_standard: usize,
    pub collection: usize,
    pub uses: usize,
    pub collection_details: usize,
    pub programmable_config: usize,
}

pub fn metadata_offsets(data: &[u8]) -> MetadataOffsets {
    let mut o = 1 + 32 + 32;
    for _ in 0..3 {
        let len = u32::from_le_bytes(data[o..o + 4].try_into().unwrap()) as usize;
        o += 4 + len;
    }
    o += 2;
    if data[o] == 1 {
        let n = u32::from_le_bytes(data[o + 1..o + 5].try_into().unwrap()) as usize;
        o += 1 + 4 + n * 34;
    } else {
        o += 1;
    }
    o += 2;
    let edition_nonce = o;
    o += if data[o] == 1 { 2 } else { 1 };
    let token_standard = o;
    o += if data[o] == 1 { 2 } else { 1 };
    let collection = o;
    o += if data[o] == 1 { 1 + 1 + 32 } else { 1 };
    let uses = o;
    o += if data[o] == 1 { 1 + 1 + 8 + 8 } else { 1 };
    let collection_details = o;
    o += if data[o] == 1 { 1 + 1 + 8 } else { 1 };
    MetadataOffsets {
        edition_nonce,
        token_standard,
        collection,
        uses,
        collection_details,
        programmable_config: o,
    }
}

/// Where the Metadata's rule set tag starts: the option tag, then the key (after the config's own tag and variant byte).
pub fn rule_set_tag_offset(data: &[u8]) -> usize {
    let o = metadata_offsets(data).programmable_config;
    assert_eq!(data[o], 1, "a programmable config is present");
    assert_eq!(data[o + 1], 0, "its V1 variant");
    o + 2
}

pub fn instruction_data(name: &str, args: &[u8]) -> Vec<u8> {
    let mut data = hashv(&[format!("global:{name}").as_bytes()]).to_bytes()[..8].to_vec();
    data.extend_from_slice(args);
    data
}

pub fn borsh<T: anchor_lang::AnchorSerialize>(value: &T) -> Vec<u8> {
    let mut out = Vec::new();
    value.serialize(&mut out).unwrap();
    out
}

pub fn budget() -> Instruction {
    compute_budget_ix(1_400_000)
}

/// The addresses a pNFT instruction needs, derived from the mint. `rule_set` is what the instruction passes: the Metadata's
/// named rule set, or `None` for the absent optional account.
#[derive(Clone)]
pub struct Keys {
    pub mint: Pubkey,
    pub metadata: Pubkey,
    pub edition: Pubkey,
    pub player: Pubkey,
    pub custody: Pubkey,
    pub custody_token: Pubkey,
    pub custody_record: Pubkey,
    pub player_token: Pubkey,
    pub player_record: Pubkey,
    pub rule_set: Option<Pubkey>,
}

impl Keys {
    pub fn new(mint: Pubkey, metadata: Pubkey, edition: Pubkey, player: &Pubkey) -> Self {
        let custody = custody_address(&mint);
        let custody_token = ata(&custody, &mint);
        let player_token = ata(player, &mint);
        Keys {
            mint,
            metadata,
            edition,
            player: *player,
            custody,
            custody_token,
            custody_record: token_record(&mint, &custody_token),
            player_token,
            player_record: token_record(&mint, &player_token),
            rule_set: Some(pk(FOUNDATION_RULE_SET)),
        }
    }
}

fn w(key: Pubkey) -> AccountMeta {
    AccountMeta::new(key, false)
}
fn r(key: Pubkey) -> AccountMeta {
    AccountMeta::new_readonly(key, false)
}
fn s(key: Pubkey) -> AccountMeta {
    AccountMeta::new(key, true)
}
fn opt(key: Option<Pubkey>) -> AccountMeta {
    r(key.unwrap_or(card_margin::ID))
}
fn opt_w(key: Option<Pubkey>) -> AccountMeta {
    match key {
        Some(key) => w(key),
        None => r(card_margin::ID),
    }
}

/// The six programs and the sysvar every transfer-making instruction ends with, in the program's order.
fn transfer_tail() -> Vec<AccountMeta> {
    vec![
        r(tm()),
        r(pk(AUTH_RULES)),
        r(anchor_spl::token::ID),
        r(pk(ATA_PROGRAM)),
        r(system_program::id()),
        r(pk(SYSVAR_INSTRUCTIONS)),
    ]
}

pub fn deposit_pnft_ix(k: &Keys) -> Instruction {
    let mut accounts = vec![
        s(k.player),
        w(config_address()),
        w(loan_address(&k.mint)),
        r(k.mint),
        w(k.metadata),
        r(k.edition),
        w(k.player_token),
        w(k.player_record),
        r(k.custody),
        w(k.custody_token),
        w(k.custody_record),
        opt(k.rule_set),
    ];
    accounts.extend(transfer_tail());
    Instruction {
        program_id: card_margin::ID,
        accounts,
        data: instruction_data("deposit_pnft", &[]),
    }
}

#[allow(clippy::too_many_arguments)]
pub fn draw_pnft_ix(
    k: &Keys,
    attestor: &Pubkey,
    player_usdc: &Pubkey,
    loan_number: u64,
    terms_version: u8,
    max_fee: u64,
    min_deadline: i64,
    principal: u64,
    quote: &card_margin::quote::QuoteArgs,
    window_end: i64,
    ed25519_ix_index: u16,
) -> Instruction {
    let mut args = Vec::new();
    args.extend_from_slice(&loan_number.to_le_bytes());
    args.push(terms_version);
    args.extend_from_slice(&max_fee.to_le_bytes());
    args.extend_from_slice(&min_deadline.to_le_bytes());
    args.extend_from_slice(&principal.to_le_bytes());
    args.extend_from_slice(&borsh(quote));
    args.extend_from_slice(&window_end.to_le_bytes());
    args.extend_from_slice(&ed25519_ix_index.to_le_bytes());
    Instruction {
        program_id: card_margin::ID,
        accounts: vec![
            s(k.player),
            s(*attestor),
            w(config_address()),
            r(pool_authority()),
            w(pool_token()),
            w(loan_address(&k.mint)),
            r(k.custody),
            r(k.mint),
            r(k.metadata),
            r(k.custody_token),
            r(k.custody_record),
            r(pk(POLICY)),
            r(pk(USDC_MINT)),
            w(*player_usdc),
            r(claim_authority_address(&k.player)),
            w(claim_token_address(&k.player)),
            r(pk(SYSVAR_INSTRUCTIONS)),
            r(anchor_spl::token::ID),
            r(pk(ATA_PROGRAM)),
            r(system_program::id()),
        ],
        data: instruction_data("draw_pnft", &args),
    }
}

/// `repay`: the Config, the Pool's token account, the Player's USDC account and the USDC mint, needed for a drawn Loan.
pub fn reclaim_pnft_ix(
    k: &Keys,
    payer: &Pubkey,
    loan_number: u64,
    repay_with: Option<&Pubkey>,
) -> Instruction {
    let mut accounts = vec![
        s(k.player),
        s(*payer),
        w(loan_address(&k.mint)),
        r(k.mint),
        w(k.metadata),
        r(k.edition),
        r(k.custody),
        w(k.custody_token),
        w(k.custody_record),
        w(k.player_token),
        w(k.player_record),
        opt(k.rule_set),
    ];
    accounts.extend(transfer_tail());
    match repay_with {
        Some(player_usdc) => accounts.extend([
            w(config_address()),
            w(pool_token()),
            w(*player_usdc),
            r(pk(USDC_MINT)),
        ]),
        None => accounts.extend([
            r(card_margin::ID),
            r(card_margin::ID),
            r(card_margin::ID),
            r(card_margin::ID),
        ]),
    }
    Instruction {
        program_id: card_margin::ID,
        accounts,
        data: instruction_data("reclaim_pnft", &loan_number.to_le_bytes()),
    }
}

/// Everything `settle_pnft` reads. `player_destination` is the Player's USDC account, read only when the Player settles.
pub struct SettleKeys {
    pub caller: Pubkey,
    pub payer: Pubkey,
    pub player: Pubkey,
    pub destination_owner: Pubkey,
    pub rent_destination: Pubkey,
    pub quote_marker: Pubkey,
    pub player_destination: Option<Pubkey>,
}

pub fn settle_pnft_ix(
    k: &Keys,
    a: &SettleKeys,
    loan_number: u64,
    quote: &card_margin::quote::QuoteArgs,
) -> Instruction {
    let destination_token = ata(&a.destination_owner, &k.mint);
    let mut accounts = vec![
        s(a.caller),
        s(a.payer),
        w(config_address()),
        w(loan_address(&k.mint)),
        w(a.player),
        r(k.custody),
        r(k.mint),
        w(k.metadata),
        r(k.edition),
        w(k.custody_token),
        w(k.custody_record),
        r(a.destination_owner),
        w(destination_token),
        w(token_record(&k.mint, &destination_token)),
        opt(k.rule_set),
        w(a.rent_destination),
        w(custody_token_address(&k.mint)),
        w(pool_token()),
        opt_w(a.player_destination),
        w(claim_token_address(&a.player)),
        r(pk(USDC_MINT)),
        r(pk(POLICY)),
        w(pk(LANE_TREASURY)),
        w(a.quote_marker),
        w(pk(RENT_VAULT)),
        r(pk(SYSVAR_INSTRUCTIONS)),
        r(pk(MEMO_PROGRAM)),
        r(pk(CC_PROGRAM)),
    ];
    accounts.extend(transfer_tail());
    Instruction {
        program_id: card_margin::ID,
        accounts,
        data: instruction_data(
            "settle_pnft",
            &[loan_number.to_le_bytes().to_vec(), borsh(quote)].concat(),
        ),
    }
}

pub fn forfeit_pnft_ix(
    k: &Keys,
    caller: &Pubkey,
    treasury: &Pubkey,
    loan_number: u64,
) -> Instruction {
    let treasury_token = ata(treasury, &k.mint);
    let mut accounts = vec![
        s(*caller),
        w(config_address()),
        w(loan_address(&k.mint)),
        w(k.player),
        r(k.custody),
        r(k.mint),
        w(k.metadata),
        r(k.edition),
        w(k.custody_token),
        w(k.custody_record),
        r(*treasury),
        w(treasury_token),
        w(token_record(&k.mint, &treasury_token)),
        opt(k.rule_set),
        w(custody_token_address(&k.mint)),
        w(claim_token_address(&k.player)),
        r(pk(USDC_MINT)),
    ];
    accounts.extend(transfer_tail());
    Instruction {
        program_id: card_margin::ID,
        accounts,
        data: instruction_data("forfeit_pnft", &loan_number.to_le_bytes()),
    }
}

/// A Config ready for lending, a Pool holding 300 USDC, one real devnet pNFT held by `player` (the token account's owner
/// is the only patched byte string of the starting position), the real Metaplex programs of the cluster, and a policy
/// whose three key positions (quote signer at 72, another key at 104, rent destination at 1676) hold three keys.
pub struct PnftSetup {
    pub w: World,
    pub player: Keypair,
    pub k: Keys,
    pub player_usdc: Pubkey,
    pub rent_destination: Pubkey,
}

pub fn pnft_setup() -> PnftSetup {
    pnft_setup_with_player(Keypair::new())
}

pub fn pnft_setup_with_player(player: Keypair) -> PnftSetup {
    let mut w = initialized_with_treasury();
    let admin = w.admin.pubkey();
    let ix = fund_pool_ix(&admin, &w.admin_token, 300 * USDC);
    w.h.send(&w.admin, &[], &[ix]).unwrap();
    pnft_on(w, player)
}

/// A pNFT held by `player` in an existing World (a Config, a funded Pool, a Treasury): the Metaplex programs and the pNFT's
/// accounts are added, and the policy gets its three different keys.
pub fn pnft_on(mut w: World, player: Keypair) -> PnftSetup {
    w.h.svm.add_program(tm(), &so("mpl_token_metadata"));
    w.h.svm
        .add_program(pk(AUTH_RULES), &so("mpl_token_auth_rules"));
    let (mint, mint_account) = pnft_account("pnft_mint.devnet");
    let (metadata, metadata_account) = pnft_account("pnft_metadata.devnet");
    let (edition, edition_account) = pnft_account("pnft_master_edition.devnet");
    let (_, mut token) = pnft_account("pnft_token_account.devnet");
    let (_, record) = pnft_account("pnft_token_record.devnet");
    let (rule_set, rule_set_account) = pnft_account(&format!("rule_set.{}", cluster()));
    assert_eq!(rule_set, pk(FOUNDATION_RULE_SET));
    token.data[32..64].copy_from_slice(player.pubkey().as_ref());
    let keys = Keys::new(mint, metadata, edition, &player.pubkey());
    w.h.fund(&player.pubkey(), 10_000_000_000);
    for (key, account) in [
        (mint, mint_account),
        (metadata, metadata_account),
        (edition, edition_account),
        (keys.player_token, token),
        (keys.player_record, record),
        (rule_set, rule_set_account),
    ] {
        w.h.svm.set_account(key, account).unwrap();
    }
    let rent_destination = Pubkey::new_unique();
    w.h.patch(&pk(POLICY), |d| {
        d[POLICY_OTHER_KEY_AT..POLICY_OTHER_KEY_AT + 32]
            .copy_from_slice(Pubkey::new_unique().as_ref());
        d[POLICY_RENT_DESTINATION_AT..POLICY_RENT_DESTINATION_AT + 32]
            .copy_from_slice(rent_destination.as_ref());
    });
    let player_usdc = player_token_for(&mut w, &player.pubkey());
    PnftSetup {
        w,
        player,
        k: keys,
        player_usdc,
        rent_destination,
    }
}

/// `pnft_setup` and the Player's Deposit, which must pass.
pub fn pnft_deposited() -> PnftSetup {
    let mut s = pnft_setup();
    s.deposit().expect("a clean pNFT deposits");
    s
}

pub fn pnft_drawn() -> PnftSetup {
    let mut s = pnft_deposited();
    s.draw(&PnftDraw::valid()).expect("a valid Draw");
    s
}

impl PnftSetup {
    pub fn player_key(&self) -> Keypair {
        Keypair::from_bytes(&self.player.to_bytes()).unwrap()
    }

    pub fn lamports(&self, key: &Pubkey) -> u64 {
        lamports_of(&self.w.h, key)
    }

    pub fn deposit(&mut self) -> Result<Vec<String>, String> {
        let ix = deposit_pnft_ix(&self.k);
        let player = self.player_key();
        self.w.h.send_logs(&player, &[], &[budget(), ix])
    }

    pub fn loan(&self) -> Option<card_margin::state::Loan> {
        loan(&self.w, &self.k.mint)
    }

    pub fn loan_number(&self) -> u64 {
        self.loan().map_or(1, |l| l.loan_number)
    }

    /// The instructions of a Draw as the Player would sign them: compute budget, Ed25519 verification, the Draw.
    pub fn draw_ixs(&self, d: &PnftDraw) -> Vec<Instruction> {
        let quote = d.quote();
        let digest = quote_digest_for(
            &pk(CC_PROGRAM),
            &pk(USDC_MINT),
            &self.k.custody,
            &d.signed_asset.unwrap_or(self.k.mint),
            &quote.destination_owner,
            quote.price,
            quote.expires_at,
            quote.quote_id,
            &quote.memo,
        );
        let signer = Keypair::from_bytes(&self.w.h.quote_signer.to_bytes()).unwrap();
        let signature: [u8; 64] = signer.sign_message(&digest).as_ref().try_into().unwrap();
        let verify =
            Ed25519Spec::standard(signer.pubkey(), signature, digest.to_vec()).instruction();
        let draw = draw_pnft_ix(
            &self.k,
            &self.w.attestor,
            &self.player_usdc,
            d.loan_number.unwrap_or_else(|| self.loan_number()),
            card_margin::state::LOAN_VERSION,
            u64::MAX,
            i64::MIN,
            d.principal,
            &quote,
            d.window_end,
            1,
        );
        vec![budget(), verify, draw]
    }

    pub fn draw(&mut self, d: &PnftDraw) -> Result<Vec<String>, String> {
        let ixs = self.draw_ixs(d);
        let (player, attestor) = (
            self.player_key(),
            Keypair::from_bytes(&self.w.attestor_key.to_bytes()).unwrap(),
        );
        self.w.h.send_logs(&player, &[&attestor], &ixs)
    }

    /// Reclaim by the Player, paid for by `payer` (a different wallet), repaying when the Loan is drawn.
    pub fn reclaim(&mut self, payer: &Keypair, loan_number: u64) -> Result<Vec<String>, String> {
        let repay = self.loan().is_some_and(|l| l.principal > 0);
        let ix = reclaim_pnft_ix(
            &self.k,
            &payer.pubkey(),
            loan_number,
            repay.then_some(&self.player_usdc),
        );
        let player = self.player_key();
        if player.pubkey() == payer.pubkey() {
            return self.w.h.send_logs(payer, &[], &[budget(), ix]);
        }
        self.w.h.send_logs(payer, &[&player], &[budget(), ix])
    }

    pub fn funded(&mut self, lamports: u64) -> Keypair {
        let who = Keypair::new();
        self.w.h.fund(&who.pubkey(), lamports);
        who
    }

    /// The Sale instructions: compute budget, the Ed25519 verification of the Quote, `settle_pnft`.
    pub fn settle_ixs(&self, sale: &PnftSale) -> Vec<Instruction> {
        let quote = sale.quote();
        let digest = quote_digest_for(
            &pk(CC_PROGRAM),
            &pk(USDC_MINT),
            &self.k.custody,
            &sale.signed_asset.unwrap_or(self.k.mint),
            &quote.destination_owner,
            sale.signed_price.unwrap_or(quote.price),
            quote.expires_at,
            quote.quote_id,
            &quote.memo,
        );
        let signer = Keypair::from_bytes(&self.w.h.quote_signer.to_bytes()).unwrap();
        let signature: [u8; 64] = signer.sign_message(&digest).as_ref().try_into().unwrap();
        let verify =
            Ed25519Spec::standard(signer.pubkey(), signature, digest.to_vec()).instruction();
        let marker = Pubkey::find_program_address(&[b"quote", &digest], &pk(CC_PROGRAM)).0;
        let by_player = sale.caller.pubkey() == self.player.pubkey();
        let keys = SettleKeys {
            caller: sale.caller.pubkey(),
            payer: sale.payer.pubkey(),
            player: self.player.pubkey(),
            destination_owner: quote.destination_owner,
            rent_destination: sale.rent_destination.unwrap_or(self.rent_destination),
            quote_marker: marker,
            player_destination: sale
                .player_destination
                .unwrap_or(by_player.then_some(self.player_usdc)),
        };
        let ix = settle_pnft_ix(
            &self.k,
            &keys,
            sale.loan_number.unwrap_or_else(|| self.loan_number()),
            &quote,
        );
        vec![budget(), verify, ix]
    }

    pub fn settle(&mut self, sale: &PnftSale) -> Result<Vec<String>, String> {
        let ixs = self.settle_ixs(sale);
        let caller = Keypair::from_bytes(&sale.caller.to_bytes()).unwrap();
        let payer = Keypair::from_bytes(&sale.payer.to_bytes()).unwrap();
        if caller.pubkey() == payer.pubkey() {
            self.w.h.send_logs(&caller, &[], &ixs)
        } else if sale.payer_pays_fee {
            self.w.h.send_logs(&payer, &[&caller], &ixs)
        } else {
            self.w.h.send_logs(&caller, &[&payer], &ixs)
        }
    }

    /// A Sale by the Player at the Quote's price, paid for by the Player.
    pub fn sale_by_player(&self, price: u64) -> PnftSale {
        PnftSale::new(self.player_key(), self.player_key(), price)
    }

    /// A Sale by a stranger who also pays, after the Deadline has passed.
    pub fn sale_by_stranger(&mut self, price: u64) -> PnftSale {
        let stranger = self.funded(5_000_000_000);
        let again = Keypair::from_bytes(&stranger.to_bytes()).unwrap();
        let at = self.loan().unwrap().deadline;
        self.w.h.set_time(at);
        PnftSale::new(stranger, again, price)
    }

    pub fn forfeit(&mut self, caller: &Keypair, loan_number: u64) -> Result<Vec<String>, String> {
        let ix = forfeit_pnft_ix(
            &self.k,
            &caller.pubkey(),
            &self.w.treasury.pubkey(),
            loan_number,
        );
        let caller = Keypair::from_bytes(&caller.to_bytes()).unwrap();
        self.w.h.send_logs(&caller, &[], &[budget(), ix])
    }

    /// The time a forfeiture of this Loan opens.
    pub fn opening(&self) -> i64 {
        let l = self.loan().unwrap();
        l.window_end.max(l.drawn_at + 259_200) + 604_800
    }

    /// Makes `key` an executable account owned by the upgradeable loader, with the program's own ELF as its program data.
    pub fn make_executable(&mut self, key: &Pubkey) {
        let data_address = Pubkey::new_unique();
        let elf = std::fs::read(
            std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("../../target/deploy/card_margin.so"),
        )
        .unwrap();
        let mut programdata = vec![3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
        programdata.resize(45, 0);
        programdata.extend_from_slice(&elf);
        self.w
            .h
            .svm
            .set_account(
                data_address,
                Account {
                    lamports: 10_000_000_000,
                    data: programdata,
                    owner: solana_sdk::bpf_loader_upgradeable::id(),
                    executable: false,
                    rent_epoch: 0,
                },
            )
            .unwrap();
        let mut program = vec![2, 0, 0, 0];
        program.extend_from_slice(data_address.as_ref());
        self.w
            .h
            .svm
            .set_account(
                *key,
                Account {
                    lamports: self.lamports(key).max(1_000_000_000),
                    data: program,
                    owner: solana_sdk::bpf_loader_upgradeable::id(),
                    executable: true,
                    rent_epoch: 0,
                },
            )
            .unwrap();
    }
}

#[derive(Clone)]
pub struct PnftDraw {
    pub principal: u64,
    pub price: u64,
    pub quote_id: u64,
    pub window_end: i64,
    pub loan_number: Option<u64>,
    pub signed_asset: Option<Pubkey>,
    /// Pads the Quote's memo to this many bytes.
    pub memo_len: Option<usize>,
}

impl PnftDraw {
    /// 30 USDC against a Quote of 50 USDC, so the debt is 30.3 USDC.
    pub fn valid() -> Self {
        PnftDraw {
            principal: 30 * USDC,
            price: 50 * USDC,
            quote_id: 7,
            window_end: NOW + 72 * HOUR,
            loan_number: None,
            signed_asset: None,
            memo_len: None,
        }
    }

    pub fn quote(&self) -> card_margin::quote::QuoteArgs {
        let mut quote = quote_args(self.price);
        quote.quote_id = self.quote_id;
        if let Some(len) = self.memo_len {
            quote.memo.push_str(&"x".repeat(len - quote.memo.len()));
        }
        quote
    }
}

pub struct PnftSale {
    pub caller: Keypair,
    pub payer: Keypair,
    pub price: u64,
    pub quote_id: u64,
    pub loan_number: Option<u64>,
    pub rent_destination: Option<Pubkey>,
    /// The price the Quote's signature covers, when it differs from the one sent (`authorize_and_pay` then refuses).
    pub signed_price: Option<u64>,
    pub signed_asset: Option<Pubkey>,
    pub player_destination: Option<Option<Pubkey>>,
    /// The payer is the transaction's fee payer, so the caller pays no fee (the caller then only signs).
    pub payer_pays_fee: bool,
    /// Pads the Quote's memo to this many bytes.
    pub memo_len: Option<usize>,
}

impl PnftSale {
    pub fn new(caller: Keypair, payer: Keypair, price: u64) -> Self {
        PnftSale {
            caller,
            payer,
            price,
            quote_id: 11,
            loan_number: None,
            rent_destination: None,
            signed_price: None,
            signed_asset: None,
            player_destination: None,
            payer_pays_fee: false,
            memo_len: None,
        }
    }

    pub fn quote(&self) -> card_margin::quote::QuoteArgs {
        card_margin::quote::QuoteArgs {
            price: self.price,
            expires_at: NOW + 600 + 40 * 86_400,
            quote_id: self.quote_id,
            destination_owner: pk(DESTINATION_OWNER),
            memo: {
                let mut memo = format!("settle-{}:buyback", self.quote_id);
                if let Some(len) = self.memo_len {
                    memo.push_str(&"x".repeat(len - memo.len()));
                }
                memo
            },
        }
    }
}

pub fn assert_refused(result: Result<Vec<String>, String>, reason: &str, what: &str) {
    let error = result.expect_err(what);
    assert!(
        error.contains(reason),
        "{what}: expected {reason}, got\n{error}"
    );
}

/// Every address whose lamports the pNFT flows move, for before/after comparison.
pub fn watched(s: &PnftSetup) -> Vec<(&'static str, Pubkey)> {
    vec![
        ("player", s.player.pubkey()),
        ("player pNFT token account", s.k.player_token),
        ("player TokenRecord", s.k.player_record),
        ("custody pNFT token account", s.k.custody_token),
        ("custody TokenRecord", s.k.custody_record),
        ("loan", loan_address(&s.k.mint)),
        ("receipt (custody USDC)", custody_token_address(&s.k.mint)),
        ("rent destination", s.rent_destination),
    ]
}

/// Pins a TokenRecord to rule set revision `revision` (PATCHED: the record is rewritten). The 80-byte record is `key, bump,
/// state`, then the optional revision, delegate, delegate role and locked transfer; with no delegate anywhere, each
/// optional after the revision is one `0` byte.
pub fn pin_revision(h: &mut Harness, record: &Pubkey, revision: u64) {
    h.patch(record, |d| {
        assert_eq!(d[3], 0, "the record carries no revision to begin with");
        assert_eq!(d.len(), 80, "the 80-byte form");
        let mut pinned = d[..3].to_vec();
        pinned.push(1);
        pinned.extend_from_slice(&revision.to_le_bytes());
        pinned.extend_from_slice(&d[4..]);
        pinned.truncate(80);
        *d = pinned;
    });
}

/// What the real Auth Rules binary does with an owner transfer out of a program-derived owner under each published
/// revision of the Foundation rule set, found by running it (the spike): `None` passes, `Some(code)` fails with that
/// Auth Rules error.
pub fn old_revision_outcome(revision: u64) -> Option<&'static str> {
    match (cluster().as_str(), revision) {
        ("mainnet", 0 | 1) => Some("0x12"),
        ("mainnet", 2..=6) => Some("0xb"),
        ("mainnet", _) => None,
        (_, 0 | 1) => Some("0xb"),
        _ => None,
    }
}

pub fn revisions_published() -> u64 {
    if cluster() == "mainnet" {
        9
    } else {
        3
    }
}

/// Copies the Foundation rule set account to a new address (a real account with the same revisions), points the Metadata at
/// it and makes the instructions pass it. Token Metadata and Auth Rules judge the transfer by that account.
pub fn repoint_to_clone(s: &mut PnftSetup) -> Pubkey {
    let clone = Pubkey::new_unique();
    let account = s.w.h.svm.get_account(&pk(FOUNDATION_RULE_SET)).unwrap();
    s.w.h.svm.set_account(clone, account).unwrap();
    let metadata = s.k.metadata;
    s.w.h.patch(&metadata, |d| {
        let at = rule_set_tag_offset(d);
        d[at + 1..at + 33].copy_from_slice(clone.as_ref());
    });
    s.k.rule_set = Some(clone);
    clone
}
