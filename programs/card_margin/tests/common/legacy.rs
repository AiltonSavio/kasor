//! Shared fixtures for the legacy NFT tests (ticket 116): a legacy Token Metadata NFT (token standard 0, an SPL Token mint)
//! from mainnet, and mainnet's `cc_buyback`, policy and Token Metadata.
//!
//! Real, unchanged: the Card `Ev4HXPM5…` (mint, Metadata, MasterEdition), Collector Crypt's collection NFT `CCryptWBYk…`
//! (mint, Metadata, MasterEdition), the `cc_buyback` and Token Metadata binaries, the rent vault. `fixtures/legacy/MANIFEST.md`
//! has the slots and hashes.
//!
//! Patched, so the mainnet programs run inside the harness's World: the policy's quote signer (as every harness test
//! does) and its payment mint (bytes 1164..1196) become the harness's test USDC mint, and the mainnet treasury token
//! account's mint field follows. The Player's token account of the Card is written by the test in place of a pack pull.
use super::*;
use solana_sdk::{
    account::Account,
    instruction::{AccountMeta, Instruction},
    pubkey::Pubkey,
    signature::{Keypair, Signer},
    system_program,
};

/// The first destination on the mainnet policy's allow-list, the one real mainnet sales use.
pub const MAINNET_DESTINATION: &str = "HiGHqwYddP5N2waqUmXPdaASpMpUEvfqPr2fSawctEb";
pub const MAINNET_TREASURY: &str = "D9CEogjHA6CpS12F8St9zpSco7pQKJB5uR1RqDsuzQZk";
pub const LEGACY_CARD: &str = "Ev4HXPM5QFYCZKL2b2WAnQVjfnqYybxDbUU8oYvGeijR";
pub const POLICY_PAYMENT_MINT_AT: usize = 1164;
pub const POLICY_TREASURY_AT: usize = 1196;
pub const STANDARD_LEGACY: u8 = 2;

pub fn legacy_dir() -> std::path::PathBuf {
    fixtures_dir().join("legacy")
}

/// One of the flat JSON account files in `fixtures/legacy/`.
pub fn legacy_account(file: &str) -> (Pubkey, Account) {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let path = legacy_dir().join(format!("{file}.mainnet.json"));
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

/// Replaces devnet's `cc_buyback`, policy and Token Metadata by mainnet's, keeping the harness's quote signer and test
/// USDC mint. Returns the rent destination the mainnet policy names.
pub fn use_mainnet_cc(h: &mut Harness) -> Pubkey {
    h.svm.add_program(
        pk(CC_PROGRAM),
        &std::fs::read(legacy_dir().join("cc_buyback.mainnet.so")).unwrap(),
    );
    h.svm.add_program(
        tm(),
        &std::fs::read(legacy_dir().join("mpl_token_metadata.mainnet.so")).unwrap(),
    );
    let (policy, mut account) = legacy_account("policy");
    assert_eq!(policy, pk(POLICY));
    let usdc = pk(USDC_MINT);
    let signer = h.quote_signer.pubkey();
    {
        let d = &mut account.data;
        d[SIGNER_OFFSET..SIGNER_OFFSET + 32].copy_from_slice(signer.as_ref());
        d[POLICY_PAYMENT_MINT_AT..POLICY_PAYMENT_MINT_AT + 32].copy_from_slice(usdc.as_ref());
        assert_eq!(
            &d[POLICY_TREASURY_AT..POLICY_TREASURY_AT + 32],
            pk(MAINNET_TREASURY).as_ref()
        );
    }
    let rent_destination = Pubkey::new_from_array(
        account.data[POLICY_RENT_DESTINATION_AT..POLICY_RENT_DESTINATION_AT + 32]
            .try_into()
            .unwrap(),
    );
    h.svm.set_account(policy, account).unwrap();
    let (treasury, mut treasury_account) = legacy_account("treasury");
    treasury_account.data[0..32].copy_from_slice(usdc.as_ref());
    h.svm.set_account(treasury, treasury_account).unwrap();
    let (vault, vault_account) = legacy_account("rent_vault");
    h.svm.set_account(vault, vault_account).unwrap();
    rent_destination
}

/// The addresses a legacy instruction needs, derived from the mint.
#[derive(Clone)]
pub struct LegacyKeys {
    pub mint: Pubkey,
    pub metadata: Pubkey,
    pub edition: Pubkey,
    pub player: Pubkey,
    pub custody: Pubkey,
    pub custody_token: Pubkey,
    pub player_token: Pubkey,
}

impl LegacyKeys {
    pub fn new(mint: Pubkey, metadata: Pubkey, edition: Pubkey, player: &Pubkey) -> Self {
        let custody = custody_address(&mint);
        LegacyKeys {
            mint,
            metadata,
            edition,
            player: *player,
            custody,
            custody_token: ata(&custody, &mint),
            player_token: ata(player, &mint),
        }
    }
}

/// Places the Card's mint, Metadata and MasterEdition and Collector Crypt's collection NFT, unchanged.
pub fn place_legacy_card(h: &mut Harness) -> (Pubkey, Pubkey, Pubkey) {
    let mut keys = Vec::new();
    for file in [
        "legacy_mint",
        "legacy_metadata",
        "legacy_edition",
        "collection_mint",
        "collection_metadata",
        "collection_edition",
    ] {
        let (key, account) = legacy_account(file);
        h.svm.set_account(key, account).unwrap();
        keys.push(key);
    }
    assert_eq!(keys[0], pk(LEGACY_CARD));
    (keys[0], keys[1], keys[2])
}

/// A Config ready for lending, a Pool holding 300 USDC, mainnet's `cc_buyback`, policy and Token Metadata, and the real
/// mainnet legacy Card in `player`'s associated token account.
pub struct LegacySetup {
    pub w: World,
    pub player: Keypair,
    pub k: LegacyKeys,
    pub player_usdc: Pubkey,
    pub rent_destination: Pubkey,
}

pub fn legacy_setup() -> LegacySetup {
    let mut w = initialized_with_treasury();
    let admin = w.admin.pubkey();
    let ix = fund_pool_ix(&admin, &w.admin_token, 300 * USDC);
    w.h.send(&w.admin, &[], &[ix]).unwrap();
    legacy_on(w, Keypair::new())
}

pub fn legacy_on(mut w: World, player: Keypair) -> LegacySetup {
    let rent_destination = use_mainnet_cc(&mut w.h);
    w.h.svm
        .add_program(pk(AUTH_RULES), &pnft_program("mpl_token_auth_rules"));
    let (rule_set, rule_set_account) = pnft_account("rule_set.mainnet");
    w.h.svm.set_account(rule_set, rule_set_account).unwrap();
    let (mint, metadata, edition) = place_legacy_card(&mut w.h);
    let k = LegacyKeys::new(mint, metadata, edition, &player.pubkey());
    w.h.fund(&player.pubkey(), 10_000_000_000);
    set_token_account(&mut w.h.svm, &k.player_token, &mint, &player.pubkey(), 1);
    let player_usdc = player_token_for(&mut w, &player.pubkey());
    LegacySetup {
        w,
        player,
        k,
        player_usdc,
        rent_destination,
    }
}

/// The mainnet Auth Rules binary, for a Card migrated to a pNFT.
fn pnft_program(name: &str) -> Vec<u8> {
    std::fs::read(
        fixtures_dir()
            .join("pnft")
            .join(format!("{name}.mainnet.so")),
    )
    .unwrap()
}

impl LegacySetup {
    pub fn player_key(&self) -> Keypair {
        Keypair::from_bytes(&self.player.to_bytes()).unwrap()
    }

    pub fn funded(&mut self, lamports: u64) -> Keypair {
        let who = Keypair::new();
        self.w.h.fund(&who.pubkey(), lamports);
        who
    }

    pub fn lamports(&self, key: &Pubkey) -> u64 {
        lamports_of(&self.w.h, key)
    }

    /// Makes `authority` the update authority of the Card's Metadata and of the collection's (PATCHED), so a test can
    /// sign what Collector Crypt's update authority could.
    pub fn become_update_authority(&mut self, authority: &Pubkey) {
        let (collection_metadata, _) = legacy_account("collection_metadata");
        for metadata in [self.k.metadata, collection_metadata] {
            self.w
                .h
                .patch(&metadata, |d| d[1..33].copy_from_slice(authority.as_ref()));
        }
    }
}

/// Token Metadata's `Migrate` (discriminator 48) of one legacy NFT to a programmable NFT, as the mpl-token-metadata 5.1
/// client builds it, signed by the collection's update authority; the holder does not sign. `args` follows the
/// discriminator.
pub fn migrate_ix(
    k: &LegacyKeys,
    token: &Pubkey,
    token_owner: &Pubkey,
    payer: &Pubkey,
    authority: &Pubkey,
    args: &[u8],
) -> Instruction {
    let (collection_metadata, _) = legacy_account("collection_metadata");
    let r = |key: Pubkey| AccountMeta::new_readonly(key, false);
    let mut data = vec![48u8];
    data.extend_from_slice(args);
    Instruction {
        program_id: tm(),
        accounts: vec![
            AccountMeta::new(k.metadata, false),
            AccountMeta::new(k.edition, false),
            AccountMeta::new(*token, false),
            r(*token_owner),
            r(k.mint),
            AccountMeta::new(*payer, true),
            AccountMeta::new_readonly(*authority, true),
            r(collection_metadata),
            r(tm()),
            AccountMeta::new(token_record(&k.mint, token), false),
            r(system_program::id()),
            r(pk(SYSVAR_INSTRUCTIONS)),
            r(anchor_spl::token::ID),
            r(pk(AUTH_RULES)),
            r(pk(FOUNDATION_RULE_SET)),
        ],
        data,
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
fn opt_w(key: Option<Pubkey>) -> AccountMeta {
    match key {
        Some(key) => w(key),
        None => r(card_margin::ID),
    }
}

/// Token Metadata, the token and associated token programs, the System program and the instructions sysvar, in the
/// program's order for Deposit, Reclaim and Forfeit.
fn legacy_tail() -> Vec<AccountMeta> {
    vec![
        r(tm()),
        r(anchor_spl::token::ID),
        r(pk(ATA_PROGRAM)),
        r(system_program::id()),
        r(pk(SYSVAR_INSTRUCTIONS)),
    ]
}

pub fn deposit_legacy_ix(k: &LegacyKeys) -> Instruction {
    let mut accounts = vec![
        s(k.player),
        w(config_address()),
        w(loan_address(&k.mint)),
        r(k.mint),
        w(k.metadata),
        r(k.edition),
        w(k.player_token),
        r(k.custody),
        w(k.custody_token),
    ];
    accounts.extend(legacy_tail());
    Instruction {
        program_id: card_margin::ID,
        accounts,
        data: instruction_data("deposit_legacy", &[]),
    }
}

#[allow(clippy::too_many_arguments)]
pub fn draw_legacy_ix(
    k: &LegacyKeys,
    attestor: &Pubkey,
    player_usdc: &Pubkey,
    loan_number: u64,
    principal: u64,
    quote: &card_margin::quote::QuoteArgs,
    window_end: i64,
    ed25519_ix_index: u16,
) -> Instruction {
    let mut args = Vec::new();
    args.extend_from_slice(&loan_number.to_le_bytes());
    args.push(card_margin::state::LOAN_VERSION);
    args.extend_from_slice(&u64::MAX.to_le_bytes());
    args.extend_from_slice(&i64::MIN.to_le_bytes());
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
            r(k.edition),
            r(k.custody_token),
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
        data: instruction_data("draw_legacy", &args),
    }
}

/// `repay_with`: the Player's USDC account, for a drawn Loan; the four repayment accounts are then passed.
pub fn reclaim_legacy_ix(
    k: &LegacyKeys,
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
        r(k.custody),
        w(k.custody_token),
        w(k.player_token),
    ];
    accounts.extend(legacy_tail());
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
        data: instruction_data("reclaim_legacy", &loan_number.to_le_bytes()),
    }
}

pub fn settle_legacy_ix(
    k: &LegacyKeys,
    a: &SettleKeys,
    loan_number: u64,
    quote: &card_margin::quote::QuoteArgs,
) -> Instruction {
    let destination_token = ata(&a.destination_owner, &k.mint);
    Instruction {
        program_id: card_margin::ID,
        accounts: vec![
            s(a.caller),
            s(a.payer),
            w(config_address()),
            w(loan_address(&k.mint)),
            w(a.player),
            r(k.custody),
            r(k.mint),
            w(k.metadata),
            w(k.custody_token),
            r(a.destination_owner),
            w(destination_token),
            w(a.rent_destination),
            w(custody_token_address(&k.mint)),
            w(pool_token()),
            opt_w(a.player_destination),
            w(claim_token_address(&a.player)),
            r(pk(USDC_MINT)),
            r(pk(POLICY)),
            w(pk(MAINNET_TREASURY)),
            w(a.quote_marker),
            w(pk(RENT_VAULT)),
            r(pk(SYSVAR_INSTRUCTIONS)),
            r(pk(MEMO_PROGRAM)),
            r(pk(CC_PROGRAM)),
            r(tm()),
            r(anchor_spl::token::ID),
            r(pk(ATA_PROGRAM)),
            r(system_program::id()),
        ],
        data: instruction_data(
            "settle_legacy",
            &[loan_number.to_le_bytes().to_vec(), borsh(quote)].concat(),
        ),
    }
}

pub fn forfeit_legacy_ix(
    k: &LegacyKeys,
    caller: &Pubkey,
    treasury: &Pubkey,
    loan_number: u64,
) -> Instruction {
    let mut accounts = vec![
        s(*caller),
        w(config_address()),
        w(loan_address(&k.mint)),
        w(k.player),
        r(k.custody),
        r(k.mint),
        w(k.metadata),
        w(k.custody_token),
        r(*treasury),
        w(ata(treasury, &k.mint)),
        w(custody_token_address(&k.mint)),
        w(claim_token_address(&k.player)),
        r(pk(USDC_MINT)),
    ];
    accounts.extend(legacy_tail());
    Instruction {
        program_id: card_margin::ID,
        accounts,
        data: instruction_data("forfeit_legacy", &loan_number.to_le_bytes()),
    }
}

/// A Draw of a legacy Card: the principal, the Quote's price and id, the window, the Loan number sent.
#[derive(Clone)]
pub struct LegacyDraw {
    pub principal: u64,
    pub price: u64,
    pub quote_id: u64,
    pub window_end: i64,
    pub loan_number: Option<u64>,
    pub signed_asset: Option<Pubkey>,
    pub memo_len: Option<usize>,
}

impl LegacyDraw {
    /// 30 USDC against a Quote of 50 USDC, so the debt is 30.3 USDC.
    pub fn valid() -> Self {
        LegacyDraw {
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
        quote.destination_owner = pk(MAINNET_DESTINATION);
        if let Some(len) = self.memo_len {
            quote.memo.push_str(&"x".repeat(len - quote.memo.len()));
        }
        quote
    }
}

impl LegacySetup {
    pub fn deposit(&mut self) -> Result<Vec<String>, String> {
        let ix = deposit_legacy_ix(&self.k);
        let player = self.player_key();
        self.w.h.send_logs(&player, &[], &[budget(), ix])
    }

    pub fn loan(&self) -> Option<card_margin::state::Loan> {
        loan(&self.w, &self.k.mint)
    }

    pub fn loan_number(&self) -> u64 {
        self.loan().map_or(1, |l| l.loan_number)
    }

    fn signed(
        &self,
        asset: &Pubkey,
        quote: &card_margin::quote::QuoteArgs,
        price: u64,
    ) -> (Instruction, [u8; 32]) {
        let digest = quote_digest_for(
            &pk(CC_PROGRAM),
            &pk(USDC_MINT),
            &self.k.custody,
            asset,
            &quote.destination_owner,
            price,
            quote.expires_at,
            quote.quote_id,
            &quote.memo,
        );
        let signer = Keypair::from_bytes(&self.w.h.quote_signer.to_bytes()).unwrap();
        let signature: [u8; 64] = signer.sign_message(&digest).as_ref().try_into().unwrap();
        (
            Ed25519Spec::standard(signer.pubkey(), signature, digest.to_vec()).instruction(),
            digest,
        )
    }

    pub fn draw_ixs(&self, d: &LegacyDraw) -> Vec<Instruction> {
        let quote = d.quote();
        let (verify, _) = self.signed(&d.signed_asset.unwrap_or(self.k.mint), &quote, quote.price);
        let draw = draw_legacy_ix(
            &self.k,
            &self.w.attestor,
            &self.player_usdc,
            d.loan_number.unwrap_or_else(|| self.loan_number()),
            d.principal,
            &quote,
            d.window_end,
            1,
        );
        vec![budget(), verify, draw]
    }

    pub fn draw(&mut self, d: &LegacyDraw) -> Result<Vec<String>, String> {
        let ixs = self.draw_ixs(d);
        let (player, attestor) = (
            self.player_key(),
            Keypair::from_bytes(&self.w.attestor_key.to_bytes()).unwrap(),
        );
        self.w.h.send_logs(&player, &[&attestor], &ixs)
    }

    /// Reclaim by the Player, paid for by `payer`, repaying when the Loan is drawn.
    pub fn reclaim(&mut self, payer: &Keypair, loan_number: u64) -> Result<Vec<String>, String> {
        let repay = self.loan().is_some_and(|l| l.principal > 0);
        let ix = reclaim_legacy_ix(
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

    pub fn settle_ixs(&self, sale: &PnftSale) -> Vec<Instruction> {
        let mut quote = sale.quote();
        quote.destination_owner = pk(MAINNET_DESTINATION);
        let (verify, digest) = self.signed(
            &sale.signed_asset.unwrap_or(self.k.mint),
            &quote,
            sale.signed_price.unwrap_or(quote.price),
        );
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
        let ix = settle_legacy_ix(
            &self.k,
            &keys,
            sale.loan_number.unwrap_or_else(|| self.loan_number()),
            &quote,
        );
        vec![budget(), verify, ix]
    }

    pub fn settle(&mut self, sale: &PnftSale) -> Result<Vec<String>, String> {
        let ixs = self.settle_ixs(sale);
        self.send_settle(sale, &ixs)
    }

    /// Sends settle instructions (possibly changed by the test) signed by the sale's caller and payer.
    pub fn send_settle(
        &mut self,
        sale: &PnftSale,
        ixs: &[Instruction],
    ) -> Result<Vec<String>, String> {
        let caller = Keypair::from_bytes(&sale.caller.to_bytes()).unwrap();
        let payer = Keypair::from_bytes(&sale.payer.to_bytes()).unwrap();
        if caller.pubkey() == payer.pubkey() {
            self.w.h.send_logs(&caller, &[], ixs)
        } else {
            self.w.h.send_logs(&caller, &[&payer], ixs)
        }
    }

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
        let ix = forfeit_legacy_ix(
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

    pub fn card_balance(&self, owner: &Pubkey) -> u64 {
        self.w.h.token_balance_or_zero(&ata(owner, &self.k.mint))
    }

    /// Copies the account at `from` to a new address and returns it.
    pub fn copy_account(&mut self, from: &Pubkey) -> Pubkey {
        let account = self.w.h.svm.get_account(from).unwrap();
        let copy = Pubkey::new_unique();
        self.w.h.svm.set_account(copy, account).unwrap();
        copy
    }

    /// PATCHED: the account's owner becomes `owner`.
    pub fn set_owner(&mut self, key: &Pubkey, owner: Pubkey) {
        let mut account = self.w.h.svm.get_account(key).unwrap();
        account.owner = owner;
        self.w.h.svm.set_account(*key, account).unwrap();
    }

    /// PATCHED: the Card's MasterEdition is copied to another address and the mint names that copy as its mint and
    /// freeze authority, so the edition's canonical address is the only thing wrong. The instructions below read it.
    pub fn use_a_copy_of_the_edition(&mut self) {
        let copy = self.copy_account(&self.k.edition.clone());
        let mint = self.k.mint;
        self.w.h.patch(&mint, |d| {
            d[4..36].copy_from_slice(copy.as_ref());
            d[50..82].copy_from_slice(copy.as_ref());
        });
        self.k.edition = copy;
    }

    /// PATCHED: the Card's Metadata is copied to another address, which the instructions below read; the real one stays.
    pub fn use_a_copy_of_the_metadata(&mut self) {
        self.k.metadata = self.copy_account(&self.k.metadata.clone());
    }

    /// Patches the Card's Metadata: `f` gets the data and the field offsets.
    pub fn patch_metadata(&mut self, f: impl FnOnce(&mut Vec<u8>, MetadataOffsets)) {
        let metadata = self.k.metadata;
        self.w.h.patch(&metadata, |d| {
            let o = metadata_offsets(d);
            f(d, o)
        });
    }
}

pub fn legacy_deposited() -> LegacySetup {
    let mut s = legacy_setup();
    s.deposit().expect("a clean legacy Card deposits");
    s
}

pub fn legacy_drawn() -> LegacySetup {
    let mut s = legacy_deposited();
    s.draw(&LegacyDraw::valid()).expect("a valid legacy Draw");
    s
}

/// Puts `with` in the place of the account `key` in one instruction, for the tests that pass a substituted account.
pub fn replace_account(ix: &mut Instruction, key: &Pubkey, with: Pubkey) {
    let at = ix
        .accounts
        .iter()
        .position(|m| m.pubkey == *key)
        .expect("the instruction names the account to replace");
    ix.accounts[at].pubkey = with;
}
