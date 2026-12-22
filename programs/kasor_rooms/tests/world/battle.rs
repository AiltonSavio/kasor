//! What a Pack Battle adds to the funded room's VM: its two entries, two payments on the same terms, and the Vault's
//! signed prices.
use super::*;
use kasor::quote::{quote_digest, QuoteArgs, POLICY_SIGNER_OFFSET};
use kasor_rooms::{
    pack_message::PACK_ID_LEN,
    room::{BATTLE_HANDOVER_SECS, BATTLE_LIMIT_SECS},
    SignedPrice, BUYBACK_POLICY, BUYBACK_PROGRAM,
};

/// Two Packs of one machine: another id, the same terms.
pub const BATTLE_MEMOS: [&str; 2] = [
    MEMOS[0],
    "cc-1b7a0c52-6a1e-4b0f-9d3c-2f64a8e0b915:open:v22564:c5ca6f57e371cb40282a94ac96bd9b30fea3e4c6daba68dce47adcd55f31f460e",
];
pub const LIMIT: i64 = NOW + BATTLE_LIMIT_SECS;
pub const VALUE_CUTOFF: i64 = LIMIT - BATTLE_HANDOVER_SECS;

/// A price as the Vault signs it, with the memo it signed.
#[derive(Clone)]
pub struct Price {
    pub signed: SignedPrice,
    pub memo: String,
}

impl World {
    /// Rooms of the $25 Pack twice. Ana and Ben hold 100 USDC each and the pool 300.
    pub fn battles() -> Self {
        Self::priced(300 * USDC, [25 * USDC; 2])
    }

    /// The Vault's policy as devnet has it, with the test key where it names its price signer.
    pub fn set_policy(&mut self, at: Pubkey) {
        let mut policy = fixture_account("policy");
        policy.data[POLICY_SIGNER_OFFSET..POLICY_SIGNER_OFFSET + 32]
            .copy_from_slice(self.price_signer.pubkey().as_ref());
        self.svm.set_account(at, policy).expect("the policy");
    }

    /// The Allocation a Mystery Pack Room names. A Battle has none.
    pub fn result_account(&self, name: &str) -> Option<Pubkey> {
        (self.room(name).mode == Mode::Mystery).then(|| allocation_address(name))
    }

    pub fn open_battle(&mut self, name: &str, pack: Pack) -> Sent {
        if !self.rooms.iter().any(|room| room == name) {
            self.rooms.push(name.to_string());
        }
        let (server, ana) = (self.server.insecure_clone(), self.ana.insecure_clone());
        let mut ix = self.open_ix(name, &ana.pubkey(), &server.pubkey(), [pack; 2]);
        ix.data = kasor_rooms::instruction::OpenBattle {
            room_id: room_id(name),
            pack,
            mint: Pubkey::new_from_array([7; 32]),
        }
        .data();
        self.send(&server, &[&ana], ix)
    }

    pub fn join_battle(&mut self, name: &str) -> Sent {
        let (server, ben) = (self.server.insecure_clone(), self.ben.insecure_clone());
        let mut ix = self.join_ix(name, &ben.pubkey());
        ix.data = kasor_rooms::instruction::JoinBattle {
            mint: Pubkey::new_from_array([8; 32]),
        }
        .data();
        let budget = ComputeBudgetInstruction::set_compute_unit_limit(400_000);
        self.send_all(&server, &[&ben], &[budget, ix])
    }

    pub fn pay_on(&mut self, name: &str, index: u8, memo: &str) -> Sent {
        let order = PackOrder {
            memo: memo.to_string(),
            ..self.order(name, index)
        };
        let signer = self.vault_signer.insecure_clone();
        self.pay_with(name, index, &order, &signer, memo)
    }

    pub fn pay_battle(&mut self, name: &str, index: u8) -> Sent {
        self.pay_on(name, index, BATTLE_MEMOS[usize::from(index)])
    }

    /// Ana and Ben are in and neither Pack is paid for.
    pub fn met(&mut self, name: &str) {
        self.open_battle(name, packs()[0]).expect("open");
        self.join_battle(name).expect("join");
    }

    /// Both Packs are paid for at `NOW`.
    pub fn fought(&mut self, name: &str) {
        self.met(name);
        self.pay_battle(name, 0).expect("pay 0");
        self.pay_battle(name, 1).expect("pay 1");
        assert_eq!(self.room(name).state, RoomState::Battle);
    }

    /// The Vault's price for `card`, signed while the slot held it and naming slot `index`'s Pack.
    pub fn price(&self, name: &str, index: u8, card: &Pubkey, price: u64) -> Price {
        Price {
            signed: SignedPrice {
                card: *card,
                holder: slot_address(name, index),
                destination: Pubkey::new_from_array([5; 32]),
                price,
                expires_at: NOW + 60,
                quote_id: 77,
            },
            memo: format!(
                "{}:buyback",
                &BATTLE_MEMOS[usize::from(index)][..PACK_ID_LEN]
            ),
        }
    }

    pub fn proof(&self, signer: &Keypair, price: &Price, mint: &Pubkey) -> Instruction {
        let signed = price.signed;
        let digest = quote_digest(
            &BUYBACK_PROGRAM,
            &signed.holder,
            &signed.card,
            mint,
            &QuoteArgs {
                price: signed.price,
                expires_at: signed.expires_at,
                quote_id: signed.quote_id,
                destination_owner: signed.destination,
                memo: price.memo.clone(),
            },
        );
        ed25519_proof(signer, &digest)
    }

    pub fn record_ix(&self, name: &str, index: u8, signed: SignedPrice, at: u16) -> Instruction {
        Instruction {
            program_id: kasor_rooms::ID,
            accounts: kasor_rooms::accounts::RecordValue {
                room: room_address(name),
                policy: BUYBACK_POLICY,
                instructions: sysvar::instructions::ID,
            }
            .to_account_metas(None),
            data: kasor_rooms::instruction::RecordValue {
                index,
                signed,
                ed25519_index: at,
            }
            .data(),
        }
    }

    /// A stranger brings `price` to slot `index`, signed by the Vault.
    pub fn record(&mut self, name: &str, index: u8, price: &Price) -> Sent {
        let (signer, stranger) = (
            self.price_signer.insecure_clone(),
            self.stranger.insecure_clone(),
        );
        let ixs = [
            self.proof(&signer, price, &pk(USDC_MINT)),
            self.record_ix(name, index, price.signed, 0),
        ];
        self.send_all(&stranger, &[], &ixs)
    }

    pub fn value(&mut self, name: &str, index: u8, card: &Pubkey, price: u64) -> Sent {
        let price = self.price(name, index, card, price);
        self.record(name, index, &price)
    }
}
