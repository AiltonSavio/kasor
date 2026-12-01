//! Builders and fixtures for the Pack Split tests (ticket 77).
use super::*;
use anchor_lang::{AccountDeserialize, InstructionData, ToAccountMetas};
use anchor_spl::associated_token::get_associated_token_address;
use card_margin::state::{PackSplit, SplitConfig, SplitSettings};
use card_margin::{accounts, instruction};
use solana_sdk::{
    instruction::Instruction,
    pubkey::Pubkey,
    signature::{Keypair, Signer},
    system_program,
};

pub const MACHINE: [u8; 32] = [7; 32];
pub const QUESTION: [u8; 32] = [9; 32];

pub fn split_config_address() -> Pubkey {
    Pubkey::find_program_address(&[b"split_config"], &card_margin::ID).0
}

pub fn split_address(id: u64) -> Pubkey {
    Pubkey::find_program_address(&[b"pack_split", &id.to_le_bytes()], &card_margin::ID).0
}

pub fn escrow_address(id: u64) -> Pubkey {
    get_associated_token_address(&split_address(id), &pk(USDC_MINT))
}

pub fn settings(server: &Pubkey) -> SplitSettings {
    SplitSettings {
        server: *server,
        cc_treasury: Pubkey::new_unique(),
        cc_fee_payer: Pubkey::new_unique(),
        in_flight_cap: 250 * USDC,
        max_pot: 250 * USDC,
        join_secs: 1_800,
        buy_secs: 600,
        decide_secs: 86_400,
    }
}

pub fn init_split_config_ix(admin: &Pubkey, settings: SplitSettings) -> Instruction {
    Instruction {
        program_id: card_margin::ID,
        accounts: accounts::InitSplitConfig {
            admin: *admin,
            config: config_address(),
            split_config: split_config_address(),
            system_program: system_program::ID,
        }
        .to_account_metas(None),
        data: instruction::InitSplitConfig { settings }.data(),
    }
}

pub fn set_split_config_ix(admin: &Pubkey, settings: SplitSettings, paused: bool) -> Instruction {
    Instruction {
        program_id: card_margin::ID,
        accounts: accounts::SetSplitConfig {
            admin: *admin,
            config: config_address(),
            split_config: split_config_address(),
        }
        .to_account_metas(None),
        data: instruction::SetSplitConfig { settings, paused }.data(),
    }
}

pub fn open_split_ix(
    opener: &Pubkey,
    server: &Pubkey,
    split_id: u64,
    prices: &[u64],
    answer: u8,
) -> Instruction {
    Instruction {
        program_id: card_margin::ID,
        accounts: accounts::OpenSplit {
            opener: *opener,
            server: *server,
            config: config_address(),
            split_config: split_config_address(),
            split: split_address(split_id),
            escrow: escrow_address(split_id),
            opener_token: get_associated_token_address(opener, &pk(USDC_MINT)),
            usdc_mint: pk(USDC_MINT),
            token_program: anchor_spl::token::ID,
            associated_token_program: anchor_spl::associated_token::ID,
            system_program: system_program::ID,
        }
        .to_account_metas(None),
        data: instruction::OpenSplit {
            split_id,
            machine: MACHINE,
            buyback_bps: 8_500,
            question: QUESTION,
            prices: prices.to_vec(),
            answer,
        }
        .data(),
    }
}

pub fn join_split_ix(player: &Pubkey, split_id: u64, answer: u8, price: u64) -> Instruction {
    Instruction {
        program_id: card_margin::ID,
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
        program_id: card_margin::ID,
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
        program_id: card_margin::ID,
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

pub fn split_config(w: &World) -> SplitConfig {
    let data = w.h.svm.get_account(&split_config_address()).unwrap().data;
    SplitConfig::try_deserialize(&mut data.as_slice()).unwrap()
}

pub fn pack_split(w: &World, id: u64) -> PackSplit {
    let data = w.h.svm.get_account(&split_address(id)).unwrap().data;
    PackSplit::try_deserialize(&mut data.as_slice()).unwrap()
}

/// A Config, split settings and Kasor's server key, ready for splits.
pub struct Splits {
    pub w: World,
    pub server: Keypair,
}

pub fn splits() -> Splits {
    let mut w = initialized();
    let server = Keypair::new();
    w.h.send(
        &w.admin,
        &[],
        &[init_split_config_ix(
            &w.admin.pubkey(),
            settings(&server.pubkey()),
        )],
    )
    .unwrap();
    Splits { w, server }
}

impl Splits {
    /// Opens the next split, with the server's co-signature.
    pub fn open(&mut self, opener: &Keypair, prices: &[u64], answer: u8) -> Result<(), String> {
        let id = split_config(&self.w).next_split_id;
        let ix = open_split_ix(&opener.pubkey(), &self.server.pubkey(), id, prices, answer);
        self.w.h.send(opener, &[&self.server], &[ix])
    }

    /// Joins split 0.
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
