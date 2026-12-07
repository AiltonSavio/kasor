//! A Loan on a compressed Card: Collector Crypt's real devnet Bubblegum V2, account compression, tree and collection
//! (`cnft.rs`), with leaf 161 handed to a test Player by the collection's swapped update authority, Collector Crypt's
//! permanent transfer delegate, as a pack would deliver it. From there every move is the Player's or the Custody's.
use super::*;
use anchor_lang::{InstructionData, ToAccountMetas};
use anchor_spl::associated_token::get_associated_token_address;
use kasor::compressed_asset::{CompressedLeaf, LeafNow};
use kasor::quote::{QuoteArgs, SaleQuote};
use kasor::{accounts, instruction};
use solana_sdk::{
    instruction::Instruction,
    pubkey::Pubkey,
    signature::{Keypair, Signer},
    system_program,
};

/// Bubblegum's transfer and the sale need more than the default compute.
pub const COMPRESSED_UNITS: u32 = 600_000;

pub fn compressed_budget() -> Instruction {
    compute_budget_ix(COMPRESSED_UNITS)
}

pub fn sale_quote(q: &QuoteArgs) -> SaleQuote {
    SaleQuote {
        price: q.price,
        expires_at: q.expires_at,
        quote_id: q.quote_id,
        memo: q.memo.clone(),
    }
}

pub struct CompressedSetup {
    pub w: World,
    pub player: Keypair,
    /// Collector Crypt's permanent transfer, burn and freeze delegate in these tests.
    pub delegate: Keypair,
    /// The leaf as it stands; `card.owner` is who held it when the test last moved it.
    pub card: Cnft,
    pub player_usdc: Pubkey,
}

pub fn compressed_setup() -> CompressedSetup {
    let mut w = initialized_with_treasury();
    let admin = w.admin.pubkey();
    let ix = fund_pool_ix(&admin, &w.admin_token, 300 * USDC);
    w.h.send(&w.admin, &[], &[ix]).unwrap();
    compressed_on(w, Keypair::new())
}

pub fn compressed_on(mut w: World, player: Keypair) -> CompressedSetup {
    let delegate = use_compressed(&mut w.h);
    w.h.fund(&player.pubkey(), 10_000_000_000);
    let card = deliver_compressed(&mut w.h, &delegate, &player.pubkey());
    let player_usdc = player_token_for(&mut w, &player.pubkey());
    CompressedSetup {
        w,
        player,
        delegate,
        card,
        player_usdc,
    }
}

impl CompressedSetup {
    pub fn player_key(&self) -> Keypair {
        copy_keypair(&self.player)
    }

    pub fn id(&self) -> Pubkey {
        self.card.id
    }

    pub fn custody(&self) -> Pubkey {
        custody_address(&self.card.id)
    }

    pub fn root(&self) -> [u8; 32] {
        tree_root(&self.w.h, &self.card.tree)
    }

    /// The leaf's arguments now, against the tree's current root.
    pub fn leaf(&self) -> CompressedLeaf {
        self.card.leaf(self.root())
    }

    pub fn holds(&self, who: &Pubkey) -> bool {
        compressed_owned_by(&self.w.h, &self.delegate, &self.card, who)
    }

    /// Collector Crypt's delegate moves the leaf, wherever it is, to `to`.
    pub fn move_by_collector_crypt(&mut self, to: &Pubkey) {
        let from = self.card.held_by(&self.owner_now());
        self.card = move_compressed(&mut self.w.h, &self.delegate, &from, to);
    }

    fn owner_now(&self) -> Pubkey {
        [self.player.pubkey(), self.custody()]
            .into_iter()
            .find(|who| self.holds(who))
            .expect("the leaf is with the Player or the Custody")
    }

    pub fn deposit_ix(&self, leaf: CompressedLeaf) -> Instruction {
        let c = &self.card;
        let mut metas = accounts::DepositCompressed {
            player: self.player.pubkey(),
            config: config_address(),
            loan: loan_address(&c.id),
            card: c.id,
            custody: self.custody(),
            tree_config: c.tree_config,
            merkle_tree: c.tree,
            collection: c.collection,
            system_program: system_program::ID,
            bubblegum_program: pk(BUBBLEGUM),
            compression_program: pk(ACCOUNT_COMPRESSION),
            log_wrapper: pk(NOOP),
        }
        .to_account_metas(None);
        metas.extend(c.proof_metas());
        Instruction {
            program_id: kasor::ID,
            accounts: metas,
            data: instruction::DepositCompressed { leaf }.data(),
        }
    }

    pub fn deposit(&mut self) -> Result<Vec<String>, String> {
        let ix = self.deposit_ix(self.leaf());
        let player = self.player_key();
        let logs = self
            .w
            .h
            .send_logs(&player, &[], &[compressed_budget(), ix])?;
        self.card = self.card.held_by(&self.custody());
        Ok(logs)
    }

    fn signed(&self, asset: &Pubkey, quote: &QuoteArgs, price: u64) -> (Instruction, [u8; 32]) {
        let digest = quote_digest_for(
            &pk(CC_PROGRAM),
            &pk(USDC_MINT),
            &self.custody(),
            asset,
            &quote.destination_owner,
            price,
            quote.expires_at,
            quote.quote_id,
            &quote.memo,
        );
        let signer = copy_keypair(&self.w.h.quote_signer);
        let signature: [u8; 64] = signer.sign_message(&digest).as_ref().try_into().unwrap();
        (
            Ed25519Spec::standard(signer.pubkey(), signature, digest.to_vec()).instruction(),
            digest,
        )
    }

    pub fn draw_ix(&self, d: &CardDraw, leaf: CompressedLeaf) -> Instruction {
        let c = &self.card;
        let quote = d.quote();
        let player = self.player.pubkey();
        let mut metas = accounts::DrawCompressed {
            player,
            attestor: self.w.attestor,
            config: config_address(),
            pool_authority: pool_authority(),
            pool_token: pool_token(),
            loan: loan_address(&c.id),
            custody: self.custody(),
            destination_owner: quote.destination_owner,
            merkle_tree: c.tree,
            compression_program: pk(ACCOUNT_COMPRESSION),
            cc_policy: pk(POLICY),
            usdc_mint: pk(USDC_MINT),
            player_token: self.player_usdc,
            claim_authority: claim_authority_address(&player),
            claim_token: claim_token_address(&player),
            instructions: solana_sdk::sysvar::instructions::ID,
            token_program: anchor_spl::token::ID,
            associated_token_program: pk(ATA_PROGRAM),
            system_program: system_program::ID,
        }
        .to_account_metas(None);
        metas.extend(c.proof_metas());
        let terms = d.terms();
        Instruction {
            program_id: kasor::ID,
            accounts: metas,
            data: instruction::DrawCompressed {
                expected_loan_number: d.loan_number.unwrap_or_else(|| self.loan_number()),
                terms_version: terms.version,
                max_fee: terms.max_fee,
                min_deadline: terms.min_deadline,
                principal: d.principal,
                quote: sale_quote(&quote),
                window_end: d.window_end,
                leaf,
                ed25519_ix_index: 1,
            }
            .data(),
        }
    }

    pub fn draw_ixs(&self, d: &CardDraw) -> Vec<Instruction> {
        let quote = d.quote();
        let (verify, _) = self.signed(&d.signed_asset.unwrap_or(self.card.id), &quote, quote.price);
        vec![compressed_budget(), verify, self.draw_ix(d, self.leaf())]
    }

    pub fn loan(&self) -> Option<kasor::state::Loan> {
        loan(&self.w, &self.card.id)
    }

    pub fn loan_number(&self) -> u64 {
        self.loan().map_or(1, |l| l.loan_number)
    }

    pub fn reclaim_ix(
        &self,
        player: &Pubkey,
        payer: &Pubkey,
        loan_number: u64,
        repay_with: Option<&Pubkey>,
        leaf: CompressedLeaf,
    ) -> Instruction {
        let c = &self.card;
        let (config, pool, usdc, mint) = match repay_with {
            Some(usdc) => (
                Some(config_address()),
                Some(pool_token()),
                Some(*usdc),
                Some(pk(USDC_MINT)),
            ),
            None => (None, None, None, None),
        };
        let mut metas = accounts::ReclaimCompressed {
            player: *player,
            payer: *payer,
            loan: loan_address(&c.id),
            card: c.id,
            custody: self.custody(),
            leaf_delegate: self.custody(),
            tree_config: c.tree_config,
            merkle_tree: c.tree,
            collection: c.collection,
            token_program: anchor_spl::token::ID,
            system_program: system_program::ID,
            bubblegum_program: pk(BUBBLEGUM),
            compression_program: pk(ACCOUNT_COMPRESSION),
            log_wrapper: pk(NOOP),
            config,
            pool_token: pool,
            player_usdc: usdc,
            usdc_mint: mint,
        }
        .to_account_metas(None);
        metas.extend(c.proof_metas());
        Instruction {
            program_id: kasor::ID,
            accounts: metas,
            data: instruction::ReclaimCompressed {
                expected_loan_number: loan_number,
                leaf,
            }
            .data(),
        }
    }

    pub fn sale_ixs(&self, sale: &CardSale, leaf: CompressedLeaf) -> Vec<Instruction> {
        let quote = sale.quote();
        let (verify, digest) = self.signed(
            &sale.signed_asset.unwrap_or(self.card.id),
            &quote,
            sale.signed_price.unwrap_or(quote.price),
        );
        let marker = Pubkey::find_program_address(&[b"quote", &digest], &pk(CC_PROGRAM)).0;
        let c = &self.card;
        let player = self.player.pubkey();
        let by_player = sale.caller.pubkey() == player;
        let payout = if by_player {
            sale.player_destination
                .unwrap_or(Some(self.player_usdc))
                .unwrap_or_else(|| claim_token_address(&player))
        } else {
            claim_token_address(&player)
        };
        let mut metas = accounts::SettleCompressed {
            caller: sale.caller.pubkey(),
            config: config_address(),
            loan: loan_address(&c.id),
            player,
            custody: self.custody(),
            card: c.id,
            destination_owner: quote.destination_owner,
            leaf_delegate: self.custody(),
            receipt: custody_token_address(&c.id),
            pool_token: pool_token(),
            payout,
            usdc_mint: pk(USDC_MINT),
            cc_policy: pk(POLICY),
            treasury_token: pk(LANE_TREASURY),
            quote_marker: marker,
            rent_vault: pk(RENT_VAULT),
            instructions: solana_sdk::sysvar::instructions::ID,
            memo_program: pk(MEMO_PROGRAM),
            cc_program: pk(CC_PROGRAM),
            tree_config: c.tree_config,
            merkle_tree: c.tree,
            collection: c.collection,
            token_program: anchor_spl::token::ID,
            associated_token_program: pk(ATA_PROGRAM),
            system_program: system_program::ID,
            bubblegum_program: pk(BUBBLEGUM),
            compression_program: pk(ACCOUNT_COMPRESSION),
            log_wrapper: pk(NOOP),
        }
        .to_account_metas(None);
        metas.extend(c.proof_metas());
        let settle = Instruction {
            program_id: kasor::ID,
            accounts: metas,
            data: instruction::SettleCompressed {
                expected_loan_number: sale.loan_number.unwrap_or_else(|| self.loan_number()),
                quote: sale_quote(&quote),
                leaf,
            }
            .data(),
        };
        vec![compressed_budget(), verify, settle]
    }

    pub fn forfeit_ix(
        &self,
        caller: &Pubkey,
        treasury: &Pubkey,
        loan_number: u64,
        leaf: CompressedLeaf,
    ) -> Instruction {
        let c = &self.card;
        let player = self.player.pubkey();
        let mut metas = accounts::ForfeitCompressed {
            caller: *caller,
            config: config_address(),
            loan: loan_address(&c.id),
            player,
            custody: self.custody(),
            card: c.id,
            leaf_delegate: self.custody(),
            treasury: *treasury,
            receipt: custody_token_address(&c.id),
            claim_token: get_associated_token_address(
                &claim_authority_address(&player),
                &pk(USDC_MINT),
            ),
            usdc_mint: pk(USDC_MINT),
            tree_config: c.tree_config,
            merkle_tree: c.tree,
            collection: c.collection,
            token_program: anchor_spl::token::ID,
            system_program: system_program::ID,
            bubblegum_program: pk(BUBBLEGUM),
            compression_program: pk(ACCOUNT_COMPRESSION),
            log_wrapper: pk(NOOP),
        }
        .to_account_metas(None);
        metas.extend(c.proof_metas());
        Instruction {
            program_id: kasor::ID,
            accounts: metas,
            data: instruction::ForfeitCompressed {
                expected_loan_number: loan_number,
                leaf,
            }
            .data(),
        }
    }
}

impl CompressedSetup {
    /// The Card as the tree holds it now (the DAS API's `getAsset`), as `forfeit_lost_compressed` takes it.
    pub fn leaf_now(&self) -> LeafNow {
        leaf_now_of(&self.card)
    }

    /// The moment a Forfeit of the Loan opens.
    pub fn open_forfeit(&mut self) {
        let l = self.loan().unwrap();
        let start = kasor::rules::forfeit_start(l.window_end, l.drawn_at).unwrap();
        self.w.h.set_time(start);
    }

    pub fn forfeit_lost_ix(
        &self,
        caller: &Pubkey,
        loan_number: u64,
        root: [u8; 32],
        nonce: u64,
        leaf_now: LeafNow,
    ) -> Instruction {
        let c = &self.card;
        let player = self.player.pubkey();
        let mut metas = accounts::ForfeitLostCompressed {
            caller: *caller,
            config: config_address(),
            loan: loan_address(&c.id),
            player,
            custody: self.custody(),
            receipt: custody_token_address(&c.id),
            claim_token: get_associated_token_address(
                &claim_authority_address(&player),
                &pk(USDC_MINT),
            ),
            usdc_mint: pk(USDC_MINT),
            merkle_tree: c.tree,
            compression_program: pk(ACCOUNT_COMPRESSION),
            token_program: anchor_spl::token::ID,
        }
        .to_account_metas(None);
        metas.extend(c.proof_metas());
        Instruction {
            program_id: kasor::ID,
            accounts: metas,
            data: instruction::ForfeitLostCompressed {
                expected_loan_number: loan_number,
                root,
                nonce,
                leaf_now,
            }
            .data(),
        }
    }
}

/// Leaf `c` as `forfeit_lost_compressed` takes a Card that is not burned.
pub fn leaf_now_of(c: &Cnft) -> LeafNow {
    LeafNow::Leaf {
        owner: c.owner,
        delegate: c.delegate,
        data_hash: c.data_hash,
        creator_hash: c.creator_hash,
        collection_hash: solana_keccak_hasher::hashv(&[c.collection.as_ref()]).to_bytes(),
        asset_data_hash: c.asset_data_hash,
        flags: c.flags,
    }
}

pub fn compressed_deposited() -> CompressedSetup {
    let mut s = compressed_setup();
    s.deposit().expect("a clean compressed Card deposits");
    s
}

pub fn compressed_drawn() -> CompressedSetup {
    let mut s = compressed_deposited();
    let ixs = s.draw_ixs(&CardDraw::valid());
    let (player, attestor) = (s.player_key(), copy_keypair(&s.w.attestor_key));
    s.w.h
        .send_logs(&player, &[&attestor], &ixs)
        .expect("a valid compressed Draw");
    s
}
