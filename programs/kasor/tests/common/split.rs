use super::*;
use anchor_lang::{AccountDeserialize, InstructionData, ToAccountMetas};
use anchor_spl::associated_token::get_associated_token_address;
use kasor::quote::QuoteArgs;
use kasor::state::{
    PackSplit, SplitConfig, SplitSettings, SplitTerms, QUESTION_ATTESTED, QUESTION_VALUE,
};
use kasor::{accounts, instruction};
use solana_sdk::{
    instruction::Instruction,
    pubkey::Pubkey,
    signature::{Keypair, Signer},
    system_program,
};

pub const MACHINE: [u8; 32] = [7; 32];
/// Ana's, Ben's, Carla's and Dan's prices: a $25 pot.
pub const PRICES: [u64; 4] = [13 * USDC, 7_500_000, 2_750_000, 1_750_000];
pub const QUESTION: [u8; 32] = [9; 32];

pub fn split_config_address() -> Pubkey {
    Pubkey::find_program_address(&[b"split_config"], &kasor::ID).0
}

pub fn split_address(id: u64) -> Pubkey {
    Pubkey::find_program_address(&[b"pack_split", &id.to_le_bytes()], &kasor::ID).0
}

pub fn escrow_address(id: u64) -> Pubkey {
    get_associated_token_address(&split_address(id), &pk(USDC_MINT))
}

pub fn reserve_address(id: u64) -> Pubkey {
    Pubkey::find_program_address(&[b"split_reserve", split_address(id).as_ref()], &kasor::ID).0
}

pub fn reimburse_authority() -> Pubkey {
    Pubkey::find_program_address(&[b"reimburse_pool"], &kasor::ID).0
}

pub fn reimburse_pool() -> Pubkey {
    get_associated_token_address(&reimburse_authority(), &pk(USDC_MINT))
}

pub fn settings(server: &Pubkey) -> SplitSettings {
    settings_with(server, &Pubkey::new_unique(), &Pubkey::new_unique())
}

pub fn settings_with(
    server: &Pubkey,
    cc_fee_payer: &Pubkey,
    cc_treasury: &Pubkey,
) -> SplitSettings {
    SplitSettings {
        server: *server,
        cc_treasury: *cc_treasury,
        cc_fee_payer: *cc_fee_payer,
        in_flight_cap: 250 * USDC,
        max_pot: 250 * USDC,
        join_secs: 1_800,
        buy_secs: 600,
        decide_secs: 86_400,
    }
}

pub fn init_split_config_ix(admin: &Pubkey, settings: SplitSettings) -> Instruction {
    Instruction {
        program_id: kasor::ID,
        accounts: accounts::InitSplitConfig {
            admin: *admin,
            config: config_address(),
            split_config: split_config_address(),
            reimburse_authority: reimburse_authority(),
            reimburse_pool: reimburse_pool(),
            usdc_mint: pk(USDC_MINT),
            token_program: anchor_spl::token::ID,
            associated_token_program: anchor_spl::associated_token::ID,
            system_program: system_program::ID,
        }
        .to_account_metas(None),
        data: instruction::InitSplitConfig { settings }.data(),
    }
}

pub fn set_split_config_ix(admin: &Pubkey, settings: SplitSettings, paused: bool) -> Instruction {
    Instruction {
        program_id: kasor::ID,
        accounts: accounts::SetSplitConfig {
            admin: *admin,
            config: config_address(),
            split_config: split_config_address(),
        }
        .to_account_metas(None),
        data: instruction::SetSplitConfig { settings, paused }.data(),
    }
}

pub fn attested_terms() -> SplitTerms {
    SplitTerms {
        machine: MACHINE,
        buyback_bps: 8_500,
        question: QUESTION,
        question_kind: QUESTION_ATTESTED,
        bounds: [0; 6],
    }
}

pub fn tier_terms() -> SplitTerms {
    SplitTerms {
        question_kind: QUESTION_VALUE,
        bounds: [0, 30 * USDC, 55 * USDC, 125 * USDC, 0, 0],
        ..attested_terms()
    }
}

pub fn open_split_ix(
    opener: &Pubkey,
    server: &Pubkey,
    split_id: u64,
    prices: &[u64],
    answer: u8,
) -> Instruction {
    open_split_with_ix(opener, server, split_id, attested_terms(), prices, answer)
}

pub fn open_split_with_ix(
    opener: &Pubkey,
    server: &Pubkey,
    split_id: u64,
    terms: SplitTerms,
    prices: &[u64],
    answer: u8,
) -> Instruction {
    Instruction {
        program_id: kasor::ID,
        accounts: accounts::OpenSplit {
            opener: *opener,
            server: *server,
            config: config_address(),
            split_config: split_config_address(),
            split: split_address(split_id),
            escrow: escrow_address(split_id),
            reserve: reserve_address(split_id),
            opener_token: get_associated_token_address(opener, &pk(USDC_MINT)),
            usdc_mint: pk(USDC_MINT),
            token_program: anchor_spl::token::ID,
            associated_token_program: anchor_spl::associated_token::ID,
            system_program: system_program::ID,
        }
        .to_account_metas(None),
        data: instruction::OpenSplit {
            split_id,
            terms,
            prices: prices.to_vec(),
            answer,
        }
        .data(),
    }
}

pub fn join_split_ix(player: &Pubkey, split_id: u64, answer: u8, price: u64) -> Instruction {
    Instruction {
        program_id: kasor::ID,
        accounts: accounts::JoinSplit {
            player: *player,
            config: config_address(),
            split_config: split_config_address(),
            split: split_address(split_id),
            escrow: escrow_address(split_id),
            player_token: get_associated_token_address(player, &pk(USDC_MINT)),
            usdc_mint: pk(USDC_MINT),
            token_program: anchor_spl::token::ID,
        }
        .to_account_metas(None),
        data: instruction::JoinSplit { answer, price }.data(),
    }
}

pub fn cancel_split_ix(opener: &Pubkey, split_id: u64) -> Instruction {
    Instruction {
        program_id: kasor::ID,
        accounts: accounts::CancelSplit {
            opener: *opener,
            config: config_address(),
            split: split_address(split_id),
            escrow: escrow_address(split_id),
            opener_token: get_associated_token_address(opener, &pk(USDC_MINT)),
            usdc_mint: pk(USDC_MINT),
            token_program: anchor_spl::token::ID,
        }
        .to_account_metas(None),
        data: instruction::CancelSplit {}.data(),
    }
}

pub fn refund_stake_ix(caller: &Pubkey, split_id: u64, answer: u8, holder: &Pubkey) -> Instruction {
    Instruction {
        program_id: kasor::ID,
        accounts: accounts::RefundStake {
            caller: *caller,
            config: config_address(),
            split: split_address(split_id),
            escrow: escrow_address(split_id),
            holder: *holder,
            holder_token: get_associated_token_address(holder, &pk(USDC_MINT)),
            usdc_mint: pk(USDC_MINT),
            token_program: anchor_spl::token::ID,
        }
        .to_account_metas(None),
        data: instruction::RefundStake { answer }.data(),
    }
}

pub fn confirm_delivery_ix(
    server: &Pubkey,
    split_id: u64,
    winner: &Pubkey,
    answer: u8,
    quote: Option<QuoteArgs>,
    ed25519_ix_index: u16,
) -> Instruction {
    Instruction {
        program_id: kasor::ID,
        accounts: accounts::ConfirmDelivery {
            server: *server,
            split: split_address(split_id),
            split_config: split_config_address(),
            config: config_address(),
            card: pk(CARD),
            collection: pk(COLLECTION),
            winner: *winner,
            reserve: reserve_address(split_id),
            reimburse_pool: reimburse_pool(),
            cc_policy: pk(POLICY),
            instructions: solana_sdk::sysvar::instructions::ID,
            usdc_mint: pk(USDC_MINT),
            token_program: anchor_spl::token::ID,
            core_program: pk(CORE_PROGRAM),
            system_program: system_program::ID,
        }
        .to_account_metas(None),
        data: instruction::ConfirmDelivery {
            answer,
            quote,
            ed25519_ix_index,
            delivery_signature: [7; 64],
        }
        .data(),
    }
}

pub fn reimburse_stake_ix(
    caller: &Pubkey,
    split_id: u64,
    answer: u8,
    holder: &Pubkey,
    opener: &Pubkey,
) -> Instruction {
    Instruction {
        program_id: kasor::ID,
        accounts: accounts::ReimburseStake {
            caller: *caller,
            config: config_address(),
            split_config: split_config_address(),
            split: split_address(split_id),
            escrow: escrow_address(split_id),
            reserve: reserve_address(split_id),
            holder: *holder,
            holder_token: get_associated_token_address(holder, &pk(USDC_MINT)),
            opener: *opener,
            reimburse_pool: reimburse_pool(),
            opener_token: get_associated_token_address(opener, &pk(USDC_MINT)),
            usdc_mint: pk(USDC_MINT),
            token_program: anchor_spl::token::ID,
        }
        .to_account_metas(None),
        data: instruction::ReimburseStake { answer }.data(),
    }
}

pub fn release_late_card_ix(payer: &Pubkey, split_id: u64, treasury: &Pubkey) -> Instruction {
    Instruction {
        program_id: kasor::ID,
        accounts: accounts::ReleaseLateCard {
            payer: *payer,
            config: config_address(),
            split: split_address(split_id),
            card: pk(CARD),
            collection: pk(COLLECTION),
            treasury: *treasury,
            core_program: pk(CORE_PROGRAM),
            system_program: system_program::ID,
        }
        .to_account_metas(None),
        data: instruction::ReleaseLateCard {}.data(),
    }
}

pub fn close_split_ix(caller: &Pubkey, split_id: u64, opener: &Pubkey) -> Instruction {
    Instruction {
        program_id: kasor::ID,
        accounts: accounts::CloseSplit {
            caller: *caller,
            config: config_address(),
            split: split_address(split_id),
            opener: *opener,
            escrow: escrow_address(split_id),
            reserve: reserve_address(split_id),
            opener_token: get_associated_token_address(opener, &pk(USDC_MINT)),
            reimburse_pool: reimburse_pool(),
            usdc_mint: pk(USDC_MINT),
            token_program: anchor_spl::token::ID,
        }
        .to_account_metas(None),
        data: instruction::CloseSplit {}.data(),
    }
}

pub fn split_quote(w: &World, id: u64, price: u64) -> (QuoteArgs, Instruction) {
    let q = w.h.sign_quote(&split_address(id), price, 41);
    let args = QuoteArgs {
        price: q.price,
        expires_at: q.expires_at,
        quote_id: q.quote_id,
        destination_owner: pk(DESTINATION_OWNER),
        memo: q.memo.clone(),
    };
    (args, q.ed25519_ix)
}

pub fn closed(w: &World, address: &Pubkey) -> bool {
    w.h.svm
        .get_account(address)
        .is_none_or(|a| a.data.is_empty() && a.lamports == 0)
}

pub fn split_config(w: &World) -> SplitConfig {
    let data = w.h.svm.get_account(&split_config_address()).unwrap().data;
    SplitConfig::try_deserialize(&mut data.as_slice()).unwrap()
}

pub fn set_in_flight(w: &mut World, in_flight: u64) {
    let mut config = split_config(w);
    config.in_flight = in_flight;
    w.h.patch(&split_config_address(), |data| {
        let mut bytes = Vec::new();
        anchor_lang::AccountSerialize::try_serialize(&config, &mut bytes).unwrap();
        data[..bytes.len()].copy_from_slice(&bytes);
    });
}

pub fn pack_split(w: &World, id: u64) -> PackSplit {
    let data = w.h.svm.get_account(&split_address(id)).unwrap().data;
    PackSplit::try_deserialize(&mut data.as_slice()).unwrap()
}

pub struct Splits {
    pub w: World,
    pub server: Keypair,
    pub cc: Keypair,
    pub treasury: Pubkey,
}

pub fn splits() -> Splits {
    let mut w = initialized_with_treasury();
    let server = Keypair::new();
    w.h.fund(&server.pubkey(), 1_000_000_000);
    let cc = Keypair::new();
    let treasury = Pubkey::new_unique();
    set_token_account(
        &mut w.h.svm,
        &treasury,
        &pk(USDC_MINT),
        &Pubkey::new_unique(),
        0,
    );
    let ix = init_split_config_ix(
        &w.admin.pubkey(),
        settings_with(&server.pubkey(), &cc.pubkey(), &treasury),
    );
    w.h.send(&w.admin, &[], &[ix]).unwrap();
    set_token_account(
        &mut w.h.svm,
        &reimburse_pool(),
        &pk(USDC_MINT),
        &reimburse_authority(),
        500 * USDC,
    );
    Splits {
        w,
        server,
        cc,
        treasury,
    }
}

pub struct Pack {
    pub requester: Pubkey,
    pub source: Pubkey,
    pub destination: Pubkey,
    pub amount: u64,
    pub memo: String,
}

pub const MEMO: &str = "cc-feb28506-fe78-40da-a860-5a68db409316:open";

pub fn pack_message(fee_payer: &Pubkey, p: &Pack) -> Vec<u8> {
    use solana_sdk::compute_budget::ComputeBudgetInstruction;
    let transfer = anchor_spl::token::spl_token::instruction::transfer_checked(
        &anchor_spl::token::ID,
        &p.source,
        &pk(USDC_MINT),
        &p.destination,
        &p.requester,
        &[],
        p.amount,
        6,
    )
    .unwrap();
    let memo = Instruction {
        program_id: kasor::pack_message::MEMO_PROGRAM,
        accounts: vec![],
        data: p.memo.as_bytes().to_vec(),
    };
    solana_sdk::message::Message::new(
        &[
            ComputeBudgetInstruction::set_compute_unit_limit(50_000),
            memo,
            transfer,
            ComputeBudgetInstruction::set_compute_unit_price(1_000),
        ],
        Some(fee_payer),
    )
    .serialize()
}

pub fn pay_pack_ix(server: &Pubkey, split_id: u64, treasury: &Pubkey, expiry: i64) -> Instruction {
    Instruction {
        program_id: kasor::ID,
        accounts: accounts::PayPack {
            server: *server,
            split: split_address(split_id),
            split_config: split_config_address(),
            config: config_address(),
            escrow: escrow_address(split_id),
            reserve: reserve_address(split_id),
            reimburse_authority: reimburse_authority(),
            reimburse_pool: reimburse_pool(),
            cc_treasury: *treasury,
            usdc_mint: pk(USDC_MINT),
            token_program: anchor_spl::token::ID,
            instructions: solana_sdk::sysvar::instructions::ID,
        }
        .to_account_metas(None),
        data: instruction::PayPack { expiry }.data(),
    }
}

impl Splits {
    pub fn pack_for(&self, id: u64) -> Pack {
        Pack {
            requester: split_address(id),
            source: escrow_address(id),
            destination: self.treasury,
            amount: pack_split(&self.w, id).pot,
            memo: MEMO.to_string(),
        }
    }

    pub fn payment(
        &self,
        id: u64,
        signer: &Keypair,
        message: Vec<u8>,
        memo: &str,
        expiry: i64,
    ) -> Vec<Instruction> {
        let signature: [u8; 64] = signer.sign_message(&message).as_ref().try_into().unwrap();
        vec![
            compute_budget_ix(400_000),
            Ed25519Spec::standard(signer.pubkey(), signature, message).instruction(),
            Instruction {
                program_id: kasor::pack_message::MEMO_PROGRAM,
                accounts: vec![],
                data: memo.as_bytes().to_vec(),
            },
            pay_pack_ix(&self.server.pubkey(), id, &self.treasury, expiry),
        ]
    }

    pub fn pay(&mut self, id: u64) -> Result<(), String> {
        let message = pack_message(&self.cc.pubkey(), &self.pack_for(id));
        let ixs = self.payment(id, &self.cc, message, MEMO, NOW + 600);
        self.w.h.send(&self.server, &[], &ixs)
    }

    pub fn full(&mut self, prices: &[u64]) -> Vec<Keypair> {
        self.full_with(attested_terms(), prices)
    }

    pub fn full_with(&mut self, terms: SplitTerms, prices: &[u64]) -> Vec<Keypair> {
        let (ana, _) = stranger(&mut self.w, 50 * USDC);
        let ix = open_split_with_ix(&ana.pubkey(), &self.server.pubkey(), 0, terms, prices, 0);
        self.w.h.send(&ana, &[&self.server], &[ix]).unwrap();
        let mut players = vec![ana];
        for (answer, price) in prices.iter().enumerate().skip(1) {
            let (p, _) = stranger(&mut self.w, 50 * USDC);
            self.join(&p, answer as u8, *price).unwrap();
            players.push(p);
        }
        players
    }
}

impl Splits {
    pub fn open(&mut self, opener: &Keypair, prices: &[u64], answer: u8) -> Result<(), String> {
        let id = split_config(&self.w).next_split_id;
        let ix = open_split_ix(&opener.pubkey(), &self.server.pubkey(), id, prices, answer);
        self.w.h.send(opener, &[&self.server], &[ix])
    }

    pub fn join(&mut self, player: &Keypair, answer: u8, price: u64) -> Result<(), String> {
        self.w.h.send(
            player,
            &[],
            &[join_split_ix(&player.pubkey(), 0, answer, price)],
        )
    }

    pub fn pause(&mut self, paused: bool) {
        let ix = set_split_config_ix(
            &self.w.admin.pubkey(),
            settings(&self.server.pubkey()),
            paused,
        );
        self.w.h.send(&self.w.admin, &[], &[ix]).unwrap();
    }
}

/// A pNFT or Legacy NFT Card's own accounts, as a split's confirmation and late release name them.
#[derive(Clone, Copy)]
pub struct TokenCard {
    pub mint: Pubkey,
    pub metadata: Pubkey,
    pub edition: Pubkey,
    pub rule_set: Option<Pubkey>,
}

/// Collector Crypt's delivery of the devnet pNFT to `to`: the pNFT starts in a Collector Crypt wallet and moves with
/// Token Metadata's `TransferV1`, as a pack's delivery transaction moves it.
pub fn deliver_pnft(w: &mut World, to: &Pubkey) -> TokenCard {
    let cc = Keypair::new();
    w.h.fund(&cc.pubkey(), 1_000_000_000);
    let from = place_pnft(&mut w.h, &cc.pubkey());
    let to_token = ata(to, &from.mint);
    let ix = kasor::pnft_asset::transfer_v1_instruction(&kasor::pnft_asset::TransferV1Keys {
        token: from.player_token,
        token_owner: cc.pubkey(),
        destination_token: to_token,
        destination_owner: *to,
        mint: from.mint,
        metadata: from.metadata,
        edition: from.edition,
        owner_record: from.player_record,
        destination_record: token_record(&from.mint, &to_token),
        authority: cc.pubkey(),
        payer: cc.pubkey(),
        system_program: system_program::ID,
        sysvar_instructions: pk(SYSVAR_INSTRUCTIONS),
        token_program: anchor_spl::token::ID,
        associated_token_program: pk(ATA_PROGRAM),
        auth_rules_program: pk(AUTH_RULES),
        rule_set: from.rule_set,
    });
    w.h.send(&cc, &[], &[budget(), ix])
        .expect("Collector Crypt's delivery of the pNFT");
    TokenCard {
        mint: from.mint,
        metadata: from.metadata,
        edition: from.edition,
        rule_set: from.rule_set,
    }
}

/// Mainnet's Collector Crypt Legacy NFT in `to`'s associated token account, with mainnet's Token Metadata and
/// `cc_buyback` (the policy's signer swapped for the harness's).
pub fn deliver_legacy(w: &mut World, to: &Pubkey) -> TokenCard {
    use_mainnet_cc(&mut w.h);
    let (mint, metadata, edition) = place_legacy_card(&mut w.h);
    set_token_account(&mut w.h.svm, &ata(to, &mint), &mint, to, 1);
    TokenCard {
        mint,
        metadata,
        edition,
        rule_set: None,
    }
}

pub fn confirm_delivery_pnft_ix(
    server: &Pubkey,
    split_id: u64,
    card: &TokenCard,
    winner: &Pubkey,
    answer: u8,
    quote: Option<QuoteArgs>,
    ed25519_ix_index: u16,
) -> Instruction {
    let split = split_address(split_id);
    let (split_token, winner_token) = (ata(&split, &card.mint), ata(winner, &card.mint));
    Instruction {
        program_id: kasor::ID,
        accounts: accounts::ConfirmDeliveryPnft {
            server: *server,
            split,
            split_config: split_config_address(),
            config: config_address(),
            card: card.mint,
            metadata: card.metadata,
            edition: card.edition,
            split_token,
            split_record: token_record(&card.mint, &split_token),
            winner: *winner,
            winner_token,
            winner_record: token_record(&card.mint, &winner_token),
            rule_set: card.rule_set,
            reserve: reserve_address(split_id),
            reimburse_pool: reimburse_pool(),
            cc_policy: pk(POLICY),
            instructions: solana_sdk::sysvar::instructions::ID,
            usdc_mint: pk(USDC_MINT),
            token_program: anchor_spl::token::ID,
            associated_token_program: anchor_spl::associated_token::ID,
            system_program: system_program::ID,
            token_metadata_program: tm(),
            auth_rules_program: pk(AUTH_RULES),
        }
        .to_account_metas(None),
        data: instruction::ConfirmDeliveryPnft {
            answer,
            quote,
            ed25519_ix_index,
            delivery_signature: [7; 64],
        }
        .data(),
    }
}

pub fn release_late_pnft_ix(
    payer: &Pubkey,
    split_id: u64,
    card: &TokenCard,
    treasury: &Pubkey,
) -> Instruction {
    let split = split_address(split_id);
    let (split_token, treasury_token) = (ata(&split, &card.mint), ata(treasury, &card.mint));
    Instruction {
        program_id: kasor::ID,
        accounts: accounts::ReleaseLatePnft {
            payer: *payer,
            config: config_address(),
            split,
            card: card.mint,
            metadata: card.metadata,
            edition: card.edition,
            split_token,
            split_record: token_record(&card.mint, &split_token),
            treasury: *treasury,
            treasury_token,
            treasury_record: token_record(&card.mint, &treasury_token),
            rule_set: card.rule_set,
            token_program: anchor_spl::token::ID,
            associated_token_program: anchor_spl::associated_token::ID,
            system_program: system_program::ID,
            sysvar_instructions: solana_sdk::sysvar::instructions::ID,
            token_metadata_program: tm(),
            auth_rules_program: pk(AUTH_RULES),
        }
        .to_account_metas(None),
        data: instruction::ReleaseLatePnft {}.data(),
    }
}

pub fn confirm_delivery_legacy_ix(
    server: &Pubkey,
    split_id: u64,
    card: &TokenCard,
    winner: &Pubkey,
    answer: u8,
    quote: Option<QuoteArgs>,
    ed25519_ix_index: u16,
) -> Instruction {
    let split = split_address(split_id);
    Instruction {
        program_id: kasor::ID,
        accounts: accounts::ConfirmDeliveryLegacy {
            server: *server,
            split,
            split_config: split_config_address(),
            config: config_address(),
            card: card.mint,
            metadata: card.metadata,
            edition: card.edition,
            split_token: ata(&split, &card.mint),
            winner: *winner,
            winner_token: ata(winner, &card.mint),
            reserve: reserve_address(split_id),
            reimburse_pool: reimburse_pool(),
            cc_policy: pk(POLICY),
            instructions: solana_sdk::sysvar::instructions::ID,
            usdc_mint: pk(USDC_MINT),
            token_program: anchor_spl::token::ID,
            associated_token_program: anchor_spl::associated_token::ID,
            system_program: system_program::ID,
            token_metadata_program: tm(),
        }
        .to_account_metas(None),
        data: instruction::ConfirmDeliveryLegacy {
            answer,
            quote,
            ed25519_ix_index,
            delivery_signature: [7; 64],
        }
        .data(),
    }
}

pub fn release_late_legacy_ix(
    payer: &Pubkey,
    split_id: u64,
    card: &TokenCard,
    treasury: &Pubkey,
) -> Instruction {
    let split = split_address(split_id);
    Instruction {
        program_id: kasor::ID,
        accounts: accounts::ReleaseLateLegacy {
            payer: *payer,
            config: config_address(),
            split,
            card: card.mint,
            metadata: card.metadata,
            split_token: ata(&split, &card.mint),
            treasury: *treasury,
            treasury_token: ata(treasury, &card.mint),
            token_program: anchor_spl::token::ID,
            associated_token_program: anchor_spl::associated_token::ID,
            system_program: system_program::ID,
            sysvar_instructions: solana_sdk::sysvar::instructions::ID,
            token_metadata_program: tm(),
        }
        .to_account_metas(None),
        data: instruction::ReleaseLateLegacy {}.data(),
    }
}

/// Collector Crypt's signed Quote for the Card `card` held by split `id`, and its Ed25519 instruction.
pub fn split_quote_for(w: &World, id: u64, card: &Pubkey, price: u64) -> (QuoteArgs, Instruction) {
    let q = w.h.sign_quote_for(&split_address(id), card, price, 41);
    let args = QuoteArgs {
        price: q.price,
        expires_at: q.expires_at,
        quote_id: q.quote_id,
        destination_owner: pk(DESTINATION_OWNER),
        memo: q.memo.clone(),
    };
    (args, q.ed25519_ix)
}

/// A split of `PRICES` that is full and whose pack is paid for, with no Card delivered yet.
pub fn paid_split(terms: SplitTerms) -> (Splits, Vec<Keypair>) {
    let mut s = splits();
    let players = s.full_with(terms, &PRICES);
    s.pay(0).unwrap();
    (s, players)
}

/// Past the decide window, every stake paid back from the reserve: the split is Reimbursed.
pub fn reimburse_all(s: &mut Splits, players: &[Keypair]) {
    let caller = Keypair::new();
    s.w.h.fund(&caller.pubkey(), 1_000_000_000);
    s.w.h.set_time(NOW + 86_401);
    let opener = players[0].pubkey();
    for (answer, p) in players.iter().enumerate() {
        let ix = reimburse_stake_ix(&caller.pubkey(), 0, answer as u8, &p.pubkey(), &opener);
        s.w.h.send(&caller, &[], &[ix]).unwrap();
    }
}

#[allow(clippy::too_many_arguments)]
pub fn confirm_delivery_compressed_ix(
    server: &Pubkey,
    split_id: u64,
    card: &Cnft,
    root: [u8; 32],
    winner: &Pubkey,
    answer: u8,
    quote: Option<QuoteArgs>,
    ed25519_ix_index: u16,
) -> Instruction {
    let mut accounts = accounts::ConfirmDeliveryCompressed {
        server: *server,
        split: split_address(split_id),
        split_config: split_config_address(),
        config: config_address(),
        winner: *winner,
        tree_config: card.tree_config,
        merkle_tree: card.tree,
        collection: card.collection,
        reserve: reserve_address(split_id),
        reimburse_pool: reimburse_pool(),
        cc_policy: pk(POLICY),
        instructions: solana_sdk::sysvar::instructions::ID,
        usdc_mint: pk(USDC_MINT),
        token_program: anchor_spl::token::ID,
        system_program: system_program::ID,
        bubblegum_program: pk(BUBBLEGUM),
        compression_program: pk(ACCOUNT_COMPRESSION),
        log_wrapper: pk(NOOP),
    }
    .to_account_metas(None);
    accounts.extend(card.proof_metas());
    Instruction {
        program_id: kasor::ID,
        accounts,
        data: instruction::ConfirmDeliveryCompressed {
            answer,
            quote,
            ed25519_ix_index,
            delivery_signature: [7; 64],
            leaf: card.leaf(root),
        }
        .data(),
    }
}

pub fn release_late_compressed_ix(
    payer: &Pubkey,
    split_id: u64,
    card: &Cnft,
    root: [u8; 32],
    treasury: &Pubkey,
) -> Instruction {
    let mut accounts = accounts::ReleaseLateCompressed {
        payer: *payer,
        config: config_address(),
        split: split_address(split_id),
        leaf_delegate: card.delegate,
        treasury: *treasury,
        tree_config: card.tree_config,
        merkle_tree: card.tree,
        collection: card.collection,
        system_program: system_program::ID,
        bubblegum_program: pk(BUBBLEGUM),
        compression_program: pk(ACCOUNT_COMPRESSION),
        log_wrapper: pk(NOOP),
    }
    .to_account_metas(None);
    accounts.extend(card.proof_metas());
    Instruction {
        program_id: kasor::ID,
        accounts,
        data: instruction::ReleaseLateCompressed {
            leaf: card.leaf(root),
        }
        .data(),
    }
}
