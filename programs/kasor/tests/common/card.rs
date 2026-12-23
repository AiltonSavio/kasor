use super::*;
use kasor::state::Loan;
use solana_sdk::{
    instruction::Instruction,
    pubkey::Pubkey,
    signature::{Keypair, Signer},
};

#[derive(Clone, Copy)]
pub struct DrawTerms {
    pub version: u8,
    pub max_fee: u64,
    pub min_deadline: i64,
}

impl Default for DrawTerms {
    fn default() -> Self {
        DrawTerms {
            version: kasor::state::LOAN_VERSION,
            max_fee: u64::MAX,
            min_deadline: i64::MIN,
        }
    }
}

#[derive(Clone)]
pub struct CardDraw {
    pub principal: u64,
    pub price: u64,
    pub quote_id: u64,
    pub window_end: i64,
    pub loan_number: Option<u64>,
    pub signed_asset: Option<Pubkey>,
    pub expires_at: Option<i64>,
    pub destination_owner: Option<Pubkey>,
    pub memo_len: Option<usize>,
    pub terms_version: Option<u8>,
    pub max_fee: Option<u64>,
    pub min_deadline: Option<i64>,
}

impl CardDraw {
    pub fn valid() -> Self {
        CardDraw {
            principal: 30 * USDC,
            price: 50 * USDC,
            quote_id: 7,
            window_end: NOW + 72 * HOUR,
            loan_number: None,
            signed_asset: None,
            expires_at: None,
            destination_owner: None,
            memo_len: None,
            terms_version: None,
            max_fee: None,
            min_deadline: None,
        }
    }

    pub fn quote(&self) -> kasor::quote::QuoteArgs {
        let mut quote = quote_args(self.price);
        quote.quote_id = self.quote_id;
        if let Some(at) = self.expires_at {
            quote.expires_at = at;
        }
        if let Some(owner) = self.destination_owner {
            quote.destination_owner = owner;
        }
        if let Some(len) = self.memo_len {
            quote.memo.push_str(&"x".repeat(len - quote.memo.len()));
        }
        quote
    }

    pub fn terms(&self) -> DrawTerms {
        let default = DrawTerms::default();
        DrawTerms {
            version: self.terms_version.unwrap_or(default.version),
            max_fee: self.max_fee.unwrap_or(default.max_fee),
            min_deadline: self.min_deadline.unwrap_or(default.min_deadline),
        }
    }
}

pub struct CardSale {
    pub caller: Keypair,
    pub payer: Keypair,
    pub price: u64,
    pub quote_id: u64,
    pub loan_number: Option<u64>,
    pub rent_destination: Option<Pubkey>,
    pub signed_price: Option<u64>,
    pub signed_asset: Option<Pubkey>,
    pub player_destination: Option<Option<Pubkey>>,
    pub payer_pays_fee: bool,
    pub memo_len: Option<usize>,
    pub memo_prefix: String,
}

impl CardSale {
    pub fn new(caller: Keypair, payer: Keypair, price: u64) -> Self {
        CardSale {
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
            memo_prefix: String::new(),
        }
    }

    pub fn quote(&self) -> kasor::quote::QuoteArgs {
        kasor::quote::QuoteArgs {
            price: self.price,
            expires_at: NOW + 600 + 40 * 86_400,
            quote_id: self.quote_id,
            destination_owner: pk(DESTINATION_OWNER),
            memo: {
                let mut memo = format!("{}settle-{}:buyback", self.memo_prefix, self.quote_id);
                if let Some(len) = self.memo_len {
                    memo.push_str(&"x".repeat(len - memo.len()));
                }
                memo
            },
        }
    }
}

pub fn copy_keypair(key: &Keypair) -> Keypair {
    Keypair::from_bytes(&key.to_bytes()).unwrap()
}

fn usdc_holding_the_debt(w: &mut World, owner: &Pubkey) -> Pubkey {
    let token = player_token_for(w, owner);
    w.h.set_token_amount(&token, DEBT);
    token
}

pub trait CardUnderTest: Sized {
    const STANDARD: u8;
    /// A Player's own Settle names where their share goes apart from the Claim account, so it can leave it out. A
    /// compressed Settle has one payout account, which the caller rule decides.
    const NAMES_PLAYER_DESTINATION_APART: bool = true;
    /// How a Settle refuses a destination other than the Quote's. A compressed Settle takes the destination from its
    /// account, so it is the signature that no longer matches, and `cc_buyback` refuses it.
    const WRONG_DESTINATION: &'static str = "WrongDestination";
    /// The longest Quote memo, in bytes, a Draw of this standard accepts. Core's Settle carries 256 bytes within one
    /// packet; a Settle that shares its packet with a Token Metadata or Bubblegum transfer has room for 100.
    const MEMO_LIMIT: usize;

    fn held() -> Self;
    fn world(&self) -> &World;
    fn world_mut(&mut self) -> &mut World;
    fn player(&self) -> Keypair;
    fn player_usdc(&self) -> Pubkey;
    fn card(&self) -> Pubkey;
    fn holds_card(&self, owner: &Pubkey) -> bool;
    fn destination(&self) -> Pubkey;
    /// What `cc_buyback` takes for this standard after its 13 common accounts.
    fn buyback_accounts_added(&self) -> Vec<Pubkey> {
        vec![]
    }

    fn deposit(&mut self) -> Result<Vec<String>, String>;
    fn draw_quote(&self, d: &CardDraw) -> kasor::quote::QuoteArgs {
        d.quote()
    }
    fn draw_ixs(&self, d: &CardDraw) -> Vec<Instruction>;
    fn reclaim_ixs(&self, loan_number: u64, repay_from: Option<Pubkey>) -> Vec<Instruction>;
    fn reclaim_as(&mut self, thief: &Keypair) -> Result<Vec<String>, String>;
    fn settle_ixs(&self, sale: &CardSale) -> Vec<Instruction>;
    fn send_settle(&mut self, sale: &CardSale, ixs: &[Instruction]) -> Result<Vec<String>, String>;
    fn forfeit_ixs(&self, caller: &Pubkey, treasury: &Pubkey, loan_number: u64)
        -> Vec<Instruction>;

    fn settle(&mut self, sale: &CardSale) -> Result<Vec<String>, String> {
        let ixs = self.settle_ixs(sale);
        self.send_settle(sale, &ixs)
    }

    fn forfeit_to(
        &mut self,
        caller: &Keypair,
        treasury: &Pubkey,
        loan_number: u64,
    ) -> Result<Vec<String>, String> {
        let ixs = self.forfeit_ixs(&caller.pubkey(), treasury, loan_number);
        self.world_mut().h.send_logs(caller, &[], &ixs)
    }

    fn forfeit(&mut self, caller: &Keypair, loan_number: u64) -> Result<Vec<String>, String> {
        let treasury = self.world().treasury.pubkey();
        self.forfeit_to(caller, &treasury, loan_number)
    }

    fn deposited() -> Self {
        let mut c = Self::held();
        c.deposit().expect("a clean Card deposits");
        c
    }

    fn drawn() -> Self {
        let mut c = Self::deposited();
        c.draw(&CardDraw::valid()).expect("a valid Draw");
        c
    }

    fn draw(&mut self, d: &CardDraw) -> Result<Vec<String>, String> {
        let ixs = self.draw_ixs(d);
        let (player, attestor) = (self.player(), copy_keypair(&self.world().attestor_key));
        self.world_mut().h.send_logs(&player, &[&attestor], &ixs)
    }

    fn reclaim(&mut self, loan_number: u64) -> Result<Vec<String>, String> {
        let drawn = self.loan().is_some_and(|l| l.principal > 0);
        let ixs = self.reclaim_ixs(loan_number, drawn.then(|| self.player_usdc()));
        let player = self.player();
        self.world_mut().h.send_logs(&player, &[], &ixs)
    }

    fn custody(&self) -> Pubkey {
        custody_address(&self.card())
    }

    fn receipt(&self) -> Pubkey {
        custody_token_address(&self.card())
    }

    fn loan(&self) -> Option<Loan> {
        loan(self.world(), &self.card())
    }

    fn loan_number(&self) -> u64 {
        self.loan().map_or(1, |l| l.loan_number)
    }

    fn patch_loan(&mut self, at: usize, value: u8) {
        let address = loan_address(&self.card());
        self.world_mut().h.patch(&address, |d| d[at] = value);
    }

    fn set_time(&mut self, at: i64) {
        self.world_mut().h.set_time(at);
    }

    fn funded(&mut self, lamports: u64) -> Keypair {
        let who = Keypair::new();
        self.world_mut().h.fund(&who.pubkey(), lamports);
        who
    }

    fn lamports(&self, key: &Pubkey) -> u64 {
        lamports_of(&self.world().h, key)
    }

    fn usdc(&self, token: &Pubkey) -> u64 {
        self.world().h.token_balance_or_zero(token)
    }

    fn claim_balance(&self) -> u64 {
        self.usdc(&claim_token_address(&self.player().pubkey()))
    }

    fn pause(&mut self) {
        let w = self.world_mut();
        let ix = set_paused_ix(&w.admin.pubkey(), true);
        let admin = copy_keypair(&w.admin);
        w.h.send(&admin, &[], &[ix]).unwrap();
    }

    fn sale_by_player(&self, price: u64) -> CardSale {
        CardSale::new(self.player(), self.player(), price)
    }

    fn sale_by_stranger_now(&mut self, price: u64) -> CardSale {
        let stranger = self.funded(5_000_000_000);
        CardSale::new(copy_keypair(&stranger), stranger, price)
    }

    fn sale_by_stranger(&mut self, price: u64) -> CardSale {
        let at = self.loan().unwrap().deadline;
        self.set_time(at);
        self.sale_by_stranger_now(price)
    }

    fn opening(&self) -> i64 {
        let l = self.loan().unwrap();
        l.window_end.max(l.drawn_at + 259_200) + 604_800
    }
}

#[macro_export]
macro_rules! for_every_standard {
    ($($(#[$meta:meta])* fn $name:ident<$card:ident>() $body:block)*) => {$(
        mod $name {
            #[allow(unused_imports)]
            use super::*;

            fn rule<$card: CardUnderTest>() $body

            $(#[$meta])*
            #[test]
            fn core() {
                rule::<CoreCard>()
            }

            $(#[$meta])*
            #[test]
            fn pnft() {
                rule::<PnftCard>()
            }

            $(#[$meta])*
            #[test]
            fn legacy_nft() {
                rule::<LegacyCard>()
            }

            $(#[$meta])*
            #[test]
            fn compressed() {
                rule::<CompressedCard>()
            }
        }
    )*};
}

pub struct CoreCard(pub Setup);

impl CardUnderTest for CoreCard {
    const STANDARD: u8 = kasor::state::STANDARD_CORE;
    const MEMO_LIMIT: usize = 256;

    fn held() -> Self {
        CoreCard(held_with_player(Keypair::new()))
    }

    fn world(&self) -> &World {
        &self.0.w
    }

    fn world_mut(&mut self) -> &mut World {
        &mut self.0.w
    }

    fn player(&self) -> Keypair {
        copy_keypair(&self.0.player)
    }

    fn player_usdc(&self) -> Pubkey {
        self.0.player_token
    }

    fn card(&self) -> Pubkey {
        self.0.card
    }

    fn holds_card(&self, owner: &Pubkey) -> bool {
        self.0.w.h.card_owner_of(&self.0.card) == *owner
    }

    fn destination(&self) -> Pubkey {
        pk(DESTINATION_OWNER)
    }

    fn deposit(&mut self) -> Result<Vec<String>, String> {
        let s = &mut self.0;
        let ix = deposit_card_ix(&s.player.pubkey(), &s.card, &s.collection);
        let player = copy_keypair(&s.player);
        s.w.h.send_logs(&player, &[], &[ix])
    }

    fn draw_ixs(&self, d: &CardDraw) -> Vec<Instruction> {
        let s = &self.0;
        let mut a = Attempt::valid(s).priced(d.price);
        a.principal = d.principal;
        a.window_end = d.window_end;
        a.quote = d.quote();
        a.signed.quote = d.quote();
        if let Some(asset) = d.signed_asset {
            a.signed.asset = asset;
        }
        a.loan_number = Some(d.loan_number.unwrap_or_else(|| self.loan_number()));
        let terms = d.terms();
        a.terms_version = Some(terms.version);
        a.max_fee = Some(terms.max_fee);
        a.min_deadline = Some(terms.min_deadline);
        build(s, &a)
    }

    fn reclaim_ixs(&self, loan_number: u64, repay_from: Option<Pubkey>) -> Vec<Instruction> {
        let s = &self.0;
        let player = s.player.pubkey();
        vec![match repay_from {
            Some(usdc) => reclaim_paid_ix(&player, &s.card, &s.collection, loan_number, &usdc),
            None => reclaim_ix(&player, &s.card, &s.collection, loan_number),
        }]
    }

    fn reclaim_as(&mut self, thief: &Keypair) -> Result<Vec<String>, String> {
        let drawn = self.loan().is_some_and(|l| l.principal > 0);
        let s = &mut self.0;
        let ix = if drawn {
            let usdc = usdc_holding_the_debt(&mut s.w, &thief.pubkey());
            reclaim_paid_ix(&thief.pubkey(), &s.card, &s.collection, 1, &usdc)
        } else {
            reclaim_ix(&thief.pubkey(), &s.card, &s.collection, 1)
        };
        s.w.h.send_logs(thief, &[], &[ix])
    }

    fn settle_ixs(&self, sale: &CardSale) -> Vec<Instruction> {
        let quote = sale.quote();
        let s = &self.0;
        let digest = quote_digest_for(
            &pk(CC_PROGRAM),
            &pk(USDC_MINT),
            &s.custody,
            &sale.signed_asset.unwrap_or(s.card),
            &quote.destination_owner,
            sale.signed_price.unwrap_or(quote.price),
            quote.expires_at,
            quote.quote_id,
            &quote.memo,
        );
        let signer = copy_keypair(&s.w.h.quote_signer);
        let signature: [u8; 64] = signer.sign_message(&digest).as_ref().try_into().unwrap();
        let verify =
            Ed25519Spec::standard(signer.pubkey(), signature, digest.to_vec()).instruction();
        let marker = Pubkey::find_program_address(&[b"quote", &digest], &pk(CC_PROGRAM)).0;
        let by_player = sale.caller.pubkey() == s.player.pubkey();
        let ix = settle_ix(
            &SettleAccounts {
                caller: sale.caller.pubkey(),
                player: s.player.pubkey(),
                card: s.card,
                collection: s.collection,
                destination: quote.destination_owner,
                quote_marker: marker,
                player_destination: sale
                    .player_destination
                    .unwrap_or(by_player.then_some(s.player_token)),
            },
            sale.loan_number
                .unwrap_or_else(|| loan(&s.w, &s.card).map_or(1, |l| l.loan_number)),
            quote,
        );
        vec![compute_budget_ix(400_000), verify, ix]
    }

    fn send_settle(&mut self, sale: &CardSale, ixs: &[Instruction]) -> Result<Vec<String>, String> {
        assert_eq!(
            sale.caller.pubkey(),
            sale.payer.pubkey(),
            "a Core Settle has no separate payer"
        );
        let caller = copy_keypair(&sale.caller);
        self.0.w.h.send_logs(&caller, &[], ixs)
    }

    fn forfeit_ixs(
        &self,
        caller: &Pubkey,
        treasury: &Pubkey,
        loan_number: u64,
    ) -> Vec<Instruction> {
        let s = &self.0;
        vec![forfeit_ix(
            caller,
            &s.player.pubkey(),
            &s.card,
            &s.collection,
            treasury,
            loan_number,
        )]
    }
}

pub struct PnftCard(pub PnftSetup);

impl CardUnderTest for PnftCard {
    const STANDARD: u8 = kasor::state::STANDARD_PNFT;
    const MEMO_LIMIT: usize = 100;

    fn held() -> Self {
        PnftCard(pnft_setup())
    }

    fn world(&self) -> &World {
        &self.0.w
    }

    fn world_mut(&mut self) -> &mut World {
        &mut self.0.w
    }

    fn player(&self) -> Keypair {
        self.0.player_key()
    }

    fn player_usdc(&self) -> Pubkey {
        self.0.player_usdc
    }

    fn card(&self) -> Pubkey {
        self.0.k.mint
    }

    fn holds_card(&self, owner: &Pubkey) -> bool {
        self.0
            .w
            .h
            .token_balance_or_zero(&ata(owner, &self.0.k.mint))
            == 1
    }

    fn destination(&self) -> Pubkey {
        pk(DESTINATION_OWNER)
    }

    fn buyback_accounts_added(&self) -> Vec<Pubkey> {
        let k = &self.0.k;
        vec![ata(&self.destination(), &k.mint), k.metadata]
    }

    fn deposit(&mut self) -> Result<Vec<String>, String> {
        self.0.deposit()
    }

    fn draw_ixs(&self, d: &CardDraw) -> Vec<Instruction> {
        self.0.draw_ixs(d)
    }

    fn reclaim_ixs(&self, loan_number: u64, repay_from: Option<Pubkey>) -> Vec<Instruction> {
        let k = &self.0.k;
        vec![
            budget(),
            reclaim_pnft_ix(k, &k.player, loan_number, repay_from.as_ref()),
        ]
    }

    fn reclaim_as(&mut self, thief: &Keypair) -> Result<Vec<String>, String> {
        let drawn = self.loan().is_some_and(|l| l.principal > 0);
        let s = &mut self.0;
        let usdc = drawn.then(|| usdc_holding_the_debt(&mut s.w, &thief.pubkey()));
        let mut k = Keys::new(s.k.mint, s.k.metadata, s.k.edition, &thief.pubkey());
        k.rule_set = s.k.rule_set;
        let ix = reclaim_pnft_ix(&k, &thief.pubkey(), 1, usdc.as_ref());
        s.w.h.send_logs(thief, &[], &[budget(), ix])
    }

    fn settle_ixs(&self, sale: &CardSale) -> Vec<Instruction> {
        self.0.settle_ixs(sale)
    }

    fn send_settle(&mut self, sale: &CardSale, ixs: &[Instruction]) -> Result<Vec<String>, String> {
        self.0.send_settle(sale, ixs)
    }

    fn forfeit_ixs(
        &self,
        caller: &Pubkey,
        treasury: &Pubkey,
        loan_number: u64,
    ) -> Vec<Instruction> {
        vec![
            budget(),
            forfeit_pnft_ix(&self.0.k, caller, treasury, loan_number),
        ]
    }
}

pub struct LegacyCard(pub LegacySetup);

impl CardUnderTest for LegacyCard {
    const STANDARD: u8 = kasor::state::STANDARD_LEGACY;
    const MEMO_LIMIT: usize = 100;

    fn held() -> Self {
        LegacyCard(legacy_setup())
    }

    fn world(&self) -> &World {
        &self.0.w
    }

    fn world_mut(&mut self) -> &mut World {
        &mut self.0.w
    }

    fn player(&self) -> Keypair {
        self.0.player_key()
    }

    fn player_usdc(&self) -> Pubkey {
        self.0.player_usdc
    }

    fn card(&self) -> Pubkey {
        self.0.k.mint
    }

    fn holds_card(&self, owner: &Pubkey) -> bool {
        self.0.card_balance(owner) == 1
    }

    fn destination(&self) -> Pubkey {
        pk(MAINNET_DESTINATION)
    }

    fn buyback_accounts_added(&self) -> Vec<Pubkey> {
        let k = &self.0.k;
        vec![ata(&self.destination(), &k.mint), k.metadata]
    }

    fn deposit(&mut self) -> Result<Vec<String>, String> {
        self.0.deposit()
    }

    fn draw_quote(&self, d: &CardDraw) -> kasor::quote::QuoteArgs {
        self.0.draw_quote(d)
    }

    fn draw_ixs(&self, d: &CardDraw) -> Vec<Instruction> {
        self.0.draw_ixs(d)
    }

    fn reclaim_ixs(&self, loan_number: u64, repay_from: Option<Pubkey>) -> Vec<Instruction> {
        let k = &self.0.k;
        vec![
            budget(),
            reclaim_legacy_ix(k, &k.player, loan_number, repay_from.as_ref()),
        ]
    }

    fn reclaim_as(&mut self, thief: &Keypair) -> Result<Vec<String>, String> {
        let drawn = self.loan().is_some_and(|l| l.principal > 0);
        let s = &mut self.0;
        let usdc = drawn.then(|| usdc_holding_the_debt(&mut s.w, &thief.pubkey()));
        let k = LegacyKeys::new(s.k.mint, s.k.metadata, s.k.edition, &thief.pubkey());
        let ix = reclaim_legacy_ix(&k, &thief.pubkey(), 1, usdc.as_ref());
        s.w.h.send_logs(thief, &[], &[budget(), ix])
    }

    fn settle_ixs(&self, sale: &CardSale) -> Vec<Instruction> {
        self.0.settle_ixs(sale)
    }

    fn send_settle(&mut self, sale: &CardSale, ixs: &[Instruction]) -> Result<Vec<String>, String> {
        self.0.send_settle(sale, ixs)
    }

    fn forfeit_ixs(
        &self,
        caller: &Pubkey,
        treasury: &Pubkey,
        loan_number: u64,
    ) -> Vec<Instruction> {
        vec![
            budget(),
            forfeit_legacy_ix(&self.0.k, caller, treasury, loan_number),
        ]
    }
}

pub struct CompressedCard(pub CompressedSetup);

impl CardUnderTest for CompressedCard {
    const STANDARD: u8 = kasor::state::STANDARD_COMPRESSED;
    const MEMO_LIMIT: usize = 100;
    const NAMES_PLAYER_DESTINATION_APART: bool = false;
    const WRONG_DESTINATION: &'static str = "DestinationNotAllowed";

    fn held() -> Self {
        CompressedCard(compressed_setup())
    }

    fn world(&self) -> &World {
        &self.0.w
    }

    fn world_mut(&mut self) -> &mut World {
        &mut self.0.w
    }

    fn player(&self) -> Keypair {
        self.0.player_key()
    }

    fn player_usdc(&self) -> Pubkey {
        self.0.player_usdc
    }

    fn card(&self) -> Pubkey {
        self.0.id()
    }

    fn holds_card(&self, owner: &Pubkey) -> bool {
        self.0.holds(owner)
    }

    fn destination(&self) -> Pubkey {
        pk(DESTINATION_OWNER)
    }

    fn deposit(&mut self) -> Result<Vec<String>, String> {
        self.0.deposit()
    }

    fn draw_ixs(&self, d: &CardDraw) -> Vec<Instruction> {
        self.0.draw_ixs(d)
    }

    fn reclaim_ixs(&self, loan_number: u64, repay_from: Option<Pubkey>) -> Vec<Instruction> {
        let player = self.0.player.pubkey();
        vec![
            compressed_budget(),
            self.0.reclaim_ix(
                &player,
                &player,
                loan_number,
                repay_from.as_ref(),
                self.0.leaf(),
            ),
        ]
    }

    fn reclaim_as(&mut self, thief: &Keypair) -> Result<Vec<String>, String> {
        let drawn = self.loan().is_some_and(|l| l.principal > 0);
        let usdc = drawn.then(|| usdc_holding_the_debt(&mut self.0.w, &thief.pubkey()));
        let ix = self.0.reclaim_ix(
            &thief.pubkey(),
            &thief.pubkey(),
            1,
            usdc.as_ref(),
            self.0.leaf(),
        );
        self.0.w.h.send_logs(thief, &[], &[compressed_budget(), ix])
    }

    fn settle_ixs(&self, sale: &CardSale) -> Vec<Instruction> {
        self.0.sale_ixs(sale, self.0.leaf())
    }

    fn send_settle(&mut self, sale: &CardSale, ixs: &[Instruction]) -> Result<Vec<String>, String> {
        assert_eq!(
            sale.caller.pubkey(),
            sale.payer.pubkey(),
            "a compressed Settle is paid by its caller"
        );
        let caller = copy_keypair(&sale.caller);
        self.0.w.h.send_logs(&caller, &[], ixs)
    }

    fn forfeit_ixs(
        &self,
        caller: &Pubkey,
        treasury: &Pubkey,
        loan_number: u64,
    ) -> Vec<Instruction> {
        vec![
            compressed_budget(),
            self.0
                .forfeit_ix(caller, treasury, loan_number, self.0.leaf()),
        ]
    }
}
