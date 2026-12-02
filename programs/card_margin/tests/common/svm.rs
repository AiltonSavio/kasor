//! LiteSVM for the tests, in the Solana 2.x types the program and the tests are written in.
//!
//! LiteSVM 0.6 runs on Agave 2.2, whose loader refuses the final sBPF v3 format that mainnet takes and that the program
//! is built in (ticket 126). LiteSVM 0.18 runs on Agave 4.3 and loads it, but speaks Solana 4.x types. This wrapper
//! keeps the methods the tests call and converts at the boundary: keys, hashes and accounts field by field,
//! transactions through their wire bytes, which are the same in both versions.
use solana_sdk::{
    account::Account, clock::Clock, hash::Hash, pubkey::Pubkey, transaction::Transaction,
};

pub struct Svm(litesvm::LiteSVM);

/// Mainnet features held back, so the tests run as they did on LiteSVM 0.6: SPL Token rather than p-token, and rent at
/// 6,960 lamports a byte rather than SIMD-0437's 5,080.
const HELD_BACK: [solana_address::Address; 3] = [
    agave_feature_set::replace_spl_token_with_p_token::id(),
    agave_feature_set::set_lamports_per_byte_to_6333::id(),
    agave_feature_set::set_lamports_per_byte_to_5080::id(),
];

/// A landed transaction: its logs.
pub struct Landed {
    pub logs: Vec<String>,
}

/// A refused transaction: the error, and the logs up to it.
pub struct Refused {
    pub err: solana_transaction_error_v3::TransactionError,
    pub meta: Landed,
}

fn address(key: &Pubkey) -> solana_address::Address {
    solana_address::Address::new_from_array(key.to_bytes())
}

impl Svm {
    /// What `litesvm::LiteSVM::new()` builds (mainnet's active features, builtins, sysvars, the SPL programs, signature
    /// and blockhash checks), plus the precompiles, without the features in `HELD_BACK`.
    pub fn new() -> Self {
        let mut features = litesvm::LiteSVM::mainnet_feature_set();
        for feature in HELD_BACK {
            features.deactivate(&feature);
        }
        Self(
            litesvm::LiteSVM::default()
                .with_feature_set(features)
                .with_builtins()
                .with_lamports(1_000_000 * 1_000_000_000)
                .with_sysvars()
                .with_feature_accounts()
                .with_default_programs()
                .with_sigverify(true)
                .with_blockhash_check(true)
                .with_precompiles(),
        )
    }

    pub fn add_program(&mut self, id: Pubkey, elf: &[u8]) {
        self.0
            .add_program(address(&id), elf)
            .unwrap_or_else(|e| panic!("LiteSVM refuses to load program {id}: {e:?}"));
    }

    pub fn get_account(&self, key: &Pubkey) -> Option<Account> {
        self.0.get_account(&address(key)).map(|a| Account {
            lamports: a.lamports,
            data: a.data,
            owner: Pubkey::new_from_array(a.owner.to_bytes()),
            executable: a.executable,
            rent_epoch: a.rent_epoch,
        })
    }

    pub fn set_account(&mut self, key: Pubkey, account: Account) -> Result<(), String> {
        let account = solana_account_v4::Account {
            lamports: account.lamports,
            data: account.data,
            owner: address(&account.owner),
            executable: account.executable,
            rent_epoch: account.rent_epoch,
        };
        self.0
            .set_account(address(&key), account)
            .map_err(|e| format!("{e:?}"))
    }

    pub fn airdrop(&mut self, key: &Pubkey, lamports: u64) -> Result<(), String> {
        self.0
            .airdrop(&address(key), lamports)
            .map(|_| ())
            .map_err(|e| format!("{:?}", e.err))
    }

    pub fn minimum_balance_for_rent_exemption(&self, data_len: usize) -> u64 {
        self.0.minimum_balance_for_rent_exemption(data_len)
    }

    pub fn latest_blockhash(&self) -> Hash {
        Hash::new_from_array(self.0.latest_blockhash().to_bytes())
    }

    pub fn expire_blockhash(&mut self) {
        self.0.expire_blockhash();
    }

    pub fn get_sysvar<T: Sysvar>(&self) -> T {
        T::read(&self.0)
    }

    pub fn set_sysvar<T: Sysvar>(&mut self, sysvar: &T) {
        sysvar.write(&mut self.0);
    }

    pub fn send_transaction(&mut self, tx: Transaction) -> Result<Landed, Refused> {
        let wire = bincode::serialize(&tx).expect("a transaction serializes");
        let tx: solana_transaction_v4::versioned::VersionedTransaction =
            bincode::deserialize(&wire).expect("the same wire bytes in Solana 4.x");
        self.0
            .send_transaction(tx)
            .map(|meta| Landed { logs: meta.logs })
            .map_err(|failed| Refused {
                err: failed.err,
                meta: Landed {
                    logs: failed.meta.logs,
                },
            })
    }
}

/// The sysvars the tests read and set, in their 2.x types. Only the Clock is used.
pub trait Sysvar {
    fn read(svm: &litesvm::LiteSVM) -> Self;
    fn write(&self, svm: &mut litesvm::LiteSVM);
}

impl Sysvar for Clock {
    fn read(svm: &litesvm::LiteSVM) -> Self {
        let c = svm.get_sysvar::<solana_clock_v3::Clock>();
        Clock {
            slot: c.slot,
            epoch_start_timestamp: c.epoch_start_timestamp,
            epoch: c.epoch,
            leader_schedule_epoch: c.leader_schedule_epoch,
            unix_timestamp: c.unix_timestamp,
        }
    }

    fn write(&self, svm: &mut litesvm::LiteSVM) {
        svm.set_sysvar(&solana_clock_v3::Clock {
            slot: self.slot,
            epoch_start_timestamp: self.epoch_start_timestamp,
            epoch: self.epoch,
            leader_schedule_epoch: self.leader_schedule_epoch,
            unix_timestamp: self.unix_timestamp,
        });
    }
}
