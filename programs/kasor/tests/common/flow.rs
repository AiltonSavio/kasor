use super::*;
use kasor::{instruction::Draw, quote::QuoteArgs};
use solana_sdk::{
    instruction::Instruction,
    pubkey::Pubkey,
    signature::{Keypair, Signer},
};

pub const HOUR: i64 = 3_600;

pub type DataTweak = Box<dyn Fn(&mut Vec<u8>)>;
pub type EdBuilder = Box<dyn Fn(&Ed25519Spec) -> Vec<Instruction>>;
pub type QuoteChange = Box<dyn Fn(&mut QuoteArgs)>;

pub struct Setup {
    pub w: World,
    pub player: Keypair,
    pub card: Pubkey,
    pub collection: Pubkey,
    pub custody: Pubkey,
    pub player_token: Pubkey,
}

pub fn setup() -> Setup {
    setup_with_player(Keypair::new())
}

/// `setup` with a chosen Player key, for tests whose figures depend on it (address searches cost by their bump).
pub fn setup_with_player(player: Keypair) -> Setup {
    let mut s = held_with_player(player);
    let ix = deposit_card_ix(&s.player.pubkey(), &s.card, &s.collection);
    s.w.h.send(&s.player, &[], &[ix]).unwrap();
    s
}

/// A funded Pool, a Treasury, and the Card in `player`'s wallet, not yet deposited.
pub fn held_with_player(player: Keypair) -> Setup {
    let mut w = initialized_with_treasury();
    let admin = w.admin.pubkey();
    let ix = fund_pool_ix(&admin, &w.admin_token, 300 * USDC);
    w.h.send(&w.admin, &[], &[ix]).unwrap();
    w.h.fund(&player.pubkey(), 1_000_000_000);
    w.h.place_card(&player.pubkey());
    let card = pk(CARD);
    let player_token = player_token_for(&mut w, &player.pubkey());
    Setup {
        w,
        player,
        card,
        collection: pk(COLLECTION),
        custody: custody_address(&card),
        player_token,
    }
}

pub fn player_token_for(w: &mut World, player: &Pubkey) -> Pubkey {
    let token = anchor_spl::associated_token::get_associated_token_address(player, &pk(USDC_MINT));
    set_token_account(&mut w.h.svm, &token, &pk(USDC_MINT), player, 0);
    token
}

#[derive(Clone)]
pub struct Signed {
    pub seller: Pubkey,
    pub asset: Pubkey,
    pub mint: Pubkey,
    pub cc_program: Pubkey,
    pub quote: QuoteArgs,
}

pub struct Attempt {
    pub principal: u64,
    pub quote: QuoteArgs,
    pub window_end: i64,
    pub signed: Signed,
    pub signer: Keypair,
    pub attestor: Keypair,
    pub attestor_signs: bool,
    pub fake_sysvar: bool,
    pub before: Vec<Instruction>,
    pub ed_index: Option<u16>,
    pub loan_number: Option<u64>,
    pub terms_version: Option<u8>,
    pub max_fee: Option<u64>,
    pub min_deadline: Option<i64>,
    pub data_tweak: Option<DataTweak>,
    pub ed_instruction: Option<EdBuilder>,
}

pub fn quote_args(price: u64) -> QuoteArgs {
    QuoteArgs {
        price,
        expires_at: NOW + 600,
        quote_id: 7,
        destination_owner: pk(DESTINATION_OWNER),
        memo: "draw-test:buyback".to_string(),
    }
}

impl Attempt {
    pub fn valid(s: &Setup) -> Self {
        let quote = quote_args(50 * USDC);
        Attempt {
            principal: 30 * USDC,
            window_end: NOW + 72 * HOUR,
            signed: Signed {
                seller: s.custody,
                asset: s.card,
                mint: pk(USDC_MINT),
                cc_program: pk(CC_PROGRAM),
                quote: quote.clone(),
            },
            quote,
            signer: Keypair::from_bytes(&s.w.h.quote_signer.to_bytes()).unwrap(),
            attestor: Keypair::from_bytes(&s.w.attestor_key.to_bytes()).unwrap(),
            attestor_signs: true,
            fake_sysvar: false,
            before: vec![],
            ed_index: None,
            loan_number: None,
            terms_version: None,
            max_fee: None,
            min_deadline: None,
            data_tweak: None,
            ed_instruction: None,
        }
    }

    pub fn priced(mut self, price: u64) -> Self {
        self.quote.price = price;
        self.signed.quote.price = price;
        self
    }
}

/// The instructions of a Draw exactly as the Player would sign them now.
pub fn build(s: &Setup, a: &Attempt) -> Vec<Instruction> {
    let sq = &a.signed.quote;
    let digest = quote_digest_for(
        &a.signed.cc_program,
        &a.signed.mint,
        &a.signed.seller,
        &a.signed.asset,
        &sq.destination_owner,
        sq.price,
        sq.expires_at,
        sq.quote_id,
        &sq.memo,
    );
    let signature: [u8; 64] = a.signer.sign_message(&digest).as_ref().try_into().unwrap();
    let spec = Ed25519Spec::standard(a.signer.pubkey(), signature, digest.to_vec());
    let mut ixs = a.before.clone();
    let ed_at = ixs.len() as u16;
    match &a.ed_instruction {
        Some(build) => ixs.extend(build(&spec)),
        None => ixs.push(spec.instruction()),
    }
    let mut draw = draw_ix(
        &s.player.pubkey(),
        &a.attestor.pubkey(),
        &s.card,
        &s.collection,
        &s.player_token,
        Draw {
            expected_loan_number: a
                .loan_number
                .unwrap_or_else(|| loan(&s.w, &s.card).unwrap().loan_number),
            terms_version: a.terms_version.unwrap_or(kasor::state::LOAN_VERSION),
            max_fee: a.max_fee.unwrap_or(u64::MAX),
            min_deadline: a.min_deadline.unwrap_or(i64::MIN),
            principal: a.principal,
            quote: a.quote.clone(),
            window_end: a.window_end,
            ed25519_ix_index: a.ed_index.unwrap_or(ed_at),
        },
    );
    if let Some(tweak) = &a.data_tweak {
        tweak(&mut draw.data);
    }
    if !a.attestor_signs {
        draw.accounts[1].is_signer = false;
    }
    if a.fake_sysvar {
        let fake = draw
            .accounts
            .iter_mut()
            .find(|m| m.pubkey == anchor_lang::solana_program::sysvar::instructions::ID)
            .unwrap();
        fake.pubkey = Pubkey::new_unique();
    }
    ixs.push(draw);
    ixs
}

pub fn run(s: &mut Setup, a: &Attempt) -> Result<(), String> {
    let ixs = build(s, a);
    let attestor = [&a.attestor];
    let extra: &[&Keypair] = if a.attestor_signs { &attestor } else { &[] };
    s.w.h.send(&s.player, extra, &ixs)
}

/// A Loan that has been drawn: 30 USDC against a Quote of 50 USDC, so the debt is 30.3 USDC.
pub fn drawn() -> Setup {
    drawn_with_player(Keypair::new())
}

pub fn drawn_with_player(player: Keypair) -> Setup {
    let mut s = setup_with_player(player);
    let attempt = Attempt::valid(&s);
    run(&mut s, &attempt).unwrap();
    s
}

pub const DEBT: u64 = 30_300_000;

/// Opens a second Loan on a copy of the Card at a new address, drawing 30 USDC against a Quote of 50 USDC.
pub fn open_second_loan(s: &mut Setup) -> Pubkey {
    let card = Pubkey::new_unique();
    let player = s.player.pubkey();
    s.w.h.copy_card_to(&pk(CARD), card, &player);
    let ix = deposit_card_ix(&player, &card, &s.collection);
    s.w.h.send(&s.player, &[], &[ix]).unwrap();
    let (first_card, first_custody) = (s.card, s.custody);
    s.card = card;
    s.custody = custody_address(&card);
    let mut attempt = Attempt::valid(s);
    attempt.quote.quote_id = 9;
    attempt.signed.quote.quote_id = 9;
    run(s, &attempt).unwrap();
    s.card = first_card;
    s.custody = first_custody;
    card
}
