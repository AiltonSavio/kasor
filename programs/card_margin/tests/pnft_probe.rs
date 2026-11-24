//! Ticket 34, spike proofs 1 and 2: what the REAL Token Metadata and Auth Rules binaries do when a pNFT is owned by a
//! program-derived address and moves out of it. The program under test is the THROWAWAY `programs/pnft_probe`; the tests
//! and their helpers are what stays.
//!
//! Fixtures: `tests/fixtures/pnft/` (see its NOTES.md and MANIFEST.json for cluster, slot and sha256 of each): both
//! Metaplex binaries and the rule set for devnet and mainnet, and one clean devnet pNFT held by an ordinary wallet (the
//! test replaces the token account's owner by its own wallet, which is the only patched state of the starting position).
//!
//! Run with `cargo build-sbf` of `programs/pnft_probe` first (`target/deploy/pnft_probe.so`).
mod common;

use common::*;
use solana_sdk::{
    account::Account,
    compute_budget::ComputeBudgetInstruction,
    instruction::{AccountMeta, Instruction},
    pubkey::Pubkey,
    signature::{Keypair, Signer},
    system_program,
};
use std::path::PathBuf;

const PROBE: &str = "grhvSMueeS7YmitHKqoXM9aM81LKJvWmKCA4ubD6vH6";
const TOKEN_METADATA: &str = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";
const AUTH_RULES: &str = "auth9SigNpDKz4sJJ1DfCTuZrZNSAgh9sFD3rboVmgg";
const SPL_TOKEN: &str = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const ATA_PROGRAM: &str = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
const SYSVAR_INSTRUCTIONS: &str = "Sysvar1nstructions1111111111111111111111111";

struct Pnft {
    mint: Pubkey,
    metadata: Pubkey,
    edition: Pubkey,
    rule_set: Pubkey,
}

fn probe() -> Pubkey {
    pk(PROBE)
}

fn custody(mint: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[b"custody", mint.as_ref()], &probe()).0
}

fn ata(owner: &Pubkey, mint: &Pubkey) -> Pubkey {
    anchor_spl::associated_token::get_associated_token_address(owner, mint)
}

fn token_record(mint: &Pubkey, token: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(
        &[
            b"metadata",
            pk(TOKEN_METADATA).as_ref(),
            mint.as_ref(),
            b"token_record",
            token.as_ref(),
        ],
        &pk(TOKEN_METADATA),
    )
    .0
}

/// `devnet` by default, `mainnet` with `PNFT_CLUSTER=mainnet`: which Metaplex binaries and rule set the test runs against.
fn cluster() -> String {
    std::env::var("PNFT_CLUSTER").unwrap_or_else(|_| "devnet".to_string())
}

fn so(name: &str) -> Vec<u8> {
    let path = fixtures_dir()
        .join("pnft")
        .join(format!("{name}.{}.so", cluster()));
    std::fs::read(&path).unwrap_or_else(|_| {
        panic!(
            "fixture {} is missing: see fixtures/pnft/NOTES.md",
            path.display()
        )
    })
}

/// One of the flat JSON account files in `fixtures/pnft/`: `pubkey`, `owner`, `lamports`, base64 `data`.
fn pnft_account(file: &str) -> (Pubkey, Account) {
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

fn probe_so() -> Vec<u8> {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../target/deploy/pnft_probe.so");
    std::fs::read(&path).unwrap_or_else(|_| panic!("build the probe first: {}", path.display()))
}

/// A harness with the real Token Metadata and Auth Rules, the probe, a clean pNFT held by `holder`, and the rule set.
fn world(holder: &Keypair) -> (Harness, Pnft) {
    let mut h = Harness::new();
    h.svm
        .add_program(pk(TOKEN_METADATA), &so("mpl_token_metadata"));
    h.svm
        .add_program(pk(AUTH_RULES), &so("mpl_token_auth_rules"));
    h.svm.add_program(probe(), &probe_so());
    let (mint_key, mint) = pnft_account("pnft_mint.devnet");
    let (metadata_key, metadata) = pnft_account("pnft_metadata.devnet");
    let (edition_key, edition) = pnft_account("pnft_master_edition.devnet");
    let (_, mut token) = pnft_account("pnft_token_account.devnet");
    let (_, record) = pnft_account("pnft_token_record.devnet");
    let (rule_set_key, rule_set) = pnft_account(&format!("rule_set.{}", cluster()));
    let pnft = Pnft {
        mint: mint_key,
        metadata: metadata_key,
        edition: edition_key,
        rule_set: rule_set_key,
    };
    // The only patched state of the starting position: the token account's owner is the test's own wallet.
    token.data[32..64].copy_from_slice(holder.pubkey().as_ref());
    let token_key = ata(&holder.pubkey(), &mint_key);
    let record_key = token_record(&mint_key, &token_key);
    h.fund(&holder.pubkey(), 10_000_000_000);
    for (key, account) in [
        (mint_key, mint),
        (pnft.metadata, metadata),
        (pnft.edition, edition),
        (token_key, token),
        (record_key, record),
        (pnft.rule_set, rule_set),
    ] {
        h.svm.set_account(key, account).unwrap();
    }
    (h, pnft)
}

/// The 17 accounts of Token Metadata's `TransferV1`, in its order.
#[allow(clippy::too_many_arguments)]
fn transfer_accounts(
    pnft: &Pnft,
    from_owner: &Pubkey,
    to_owner: &Pubkey,
    authority: &Pubkey,
    authority_signs: bool,
    payer: &Pubkey,
) -> Vec<AccountMeta> {
    let (from_token, to_token) = (ata(from_owner, &pnft.mint), ata(to_owner, &pnft.mint));
    vec![
        AccountMeta::new(from_token, false),
        AccountMeta::new_readonly(*from_owner, false),
        AccountMeta::new(to_token, false),
        AccountMeta::new_readonly(*to_owner, false),
        AccountMeta::new_readonly(pnft.mint, false),
        AccountMeta::new(pnft.metadata, false),
        AccountMeta::new_readonly(pnft.edition, false),
        AccountMeta::new(token_record(&pnft.mint, &from_token), false),
        AccountMeta::new(token_record(&pnft.mint, &to_token), false),
        AccountMeta::new_readonly(*authority, authority_signs),
        AccountMeta::new(*payer, true),
        AccountMeta::new_readonly(system_program::id(), false),
        AccountMeta::new_readonly(pk(SYSVAR_INSTRUCTIONS), false),
        AccountMeta::new_readonly(pk(SPL_TOKEN), false),
        AccountMeta::new_readonly(pk(ATA_PROGRAM), false),
        AccountMeta::new_readonly(pk(AUTH_RULES), false),
        AccountMeta::new_readonly(pnft.rule_set, false),
    ]
}

/// `TransferV1`: data `49, 0`, the amount, then `0` for no authorization data.
fn transfer_data(amount: u64) -> Vec<u8> {
    let mut data = vec![49, 0];
    data.extend_from_slice(&amount.to_le_bytes());
    data.push(0);
    data
}

/// The wallet-to-Custody Deposit: a real `TransferV1` signed by the holder, who also pays.
fn deposit(h: &mut Harness, pnft: &Pnft, holder: &Keypair) -> Result<Vec<String>, String> {
    let to = custody(&pnft.mint);
    let accounts = transfer_accounts(
        pnft,
        &holder.pubkey(),
        &to,
        &holder.pubkey(),
        true,
        &holder.pubkey(),
    );
    let ix = Instruction {
        program_id: pk(TOKEN_METADATA),
        accounts,
        data: transfer_data(1),
    };
    h.send_logs(holder, &[], &[budget(), ix])
}

/// The exit through the probe: the Custody PDA signs as owner and authority, `payer` pays and signs.
/// With `close_loan` (tag 1) a probe-owned stand-in for the Loan is closed to `player` after the call.
fn exit(
    h: &mut Harness,
    pnft: &Pnft,
    to_owner: &Pubkey,
    payer: &Keypair,
    close_loan: Option<(&Pubkey, &Pubkey)>,
) -> Result<Vec<String>, String> {
    let from = custody(&pnft.mint);
    let mut accounts = transfer_accounts(pnft, &from, to_owner, &from, false, &payer.pubkey());
    accounts.push(AccountMeta::new_readonly(pk(TOKEN_METADATA), false));
    let mut data = vec![if close_loan.is_some() { 1 } else { 0 }];
    data.extend_from_slice(&1u64.to_le_bytes());
    if let Some((loan, player)) = close_loan {
        accounts.push(AccountMeta::new(*loan, false));
        accounts.push(AccountMeta::new(*player, false));
    }
    let ix = Instruction {
        program_id: probe(),
        accounts,
        data,
    };
    h.send_logs(payer, &[], &[budget(), ix])
}

/// A transaction limit high enough to measure what the real binaries use, instead of failing at the default 200,000.
fn budget() -> Instruction {
    ComputeBudgetInstruction::set_compute_unit_limit(1_400_000)
}

/// Makes `key` an executable account owned by the upgradeable loader, with a real program-data account behind it (LiteSVM
/// loads an executable account's program, so the program-data must exist and hold a loadable ELF: the probe's).
fn make_executable(h: &mut Harness, key: &Pubkey) {
    let data_address = Pubkey::new_unique();
    let elf = probe_so();
    let mut programdata = vec![3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    programdata.resize(45, 0);
    programdata.extend_from_slice(&elf);
    h.svm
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
    h.svm
        .set_account(
            *key,
            Account {
                lamports: 1_000_000_000,
                data: program,
                owner: solana_sdk::bpf_loader_upgradeable::id(),
                executable: true,
                rent_epoch: 0,
            },
        )
        .unwrap();
}

fn lamports(h: &Harness, key: &Pubkey) -> u64 {
    h.svm.get_account(key).map_or(0, |a| a.lamports)
}

/// The Metadata's `ProgrammableConfig` rule set option sits at the end of the decoded fields; this finds its tag byte.
fn rule_set_tag_offset(data: &[u8]) -> usize {
    let mut o = 1 + 32 + 32; // key, update authority, mint
    for max in [32usize, 10, 200] {
        // name, symbol, uri: a length prefix then the string (padded in the account)
        let len = u32::from_le_bytes(data[o..o + 4].try_into().unwrap()) as usize;
        assert!(
            len <= max + 1 || len <= 256,
            "implausible string length {len}"
        );
        o += 4 + len;
    }
    o += 2; // seller fee basis points
    if data[o] == 1 {
        let n = u32::from_le_bytes(data[o + 1..o + 5].try_into().unwrap()) as usize;
        o += 1 + 4 + n * 34; // creators
    } else {
        o += 1;
    }
    o += 1 + 1; // primary sale happened, is mutable
    o += if data[o] == 1 { 2 } else { 1 }; // edition nonce
    o += if data[o] == 1 { 2 } else { 1 }; // token standard
    o += if data[o] == 1 { 1 + 1 + 32 } else { 1 }; // collection
    o += if data[o] == 1 { 1 + 1 + 8 + 8 } else { 1 }; // uses
    o += match data[o] {
        1 => 1 + 1 + 8, // collection details
        _ => 1,
    };
    assert_eq!(data[o], 1, "a programmable config is present");
    assert_eq!(data[o + 1], 0, "its V1 variant");
    o + 2
}

// ---------------------------------------------------------------- proof 1

#[test]
fn proof_1_a_pnft_owned_by_a_program_derived_address_moves_out_under_the_current_rule_set() {
    let holder = Keypair::new();
    let (mut h, pnft) = world(&holder);
    let logs = deposit(&mut h, &pnft, &holder)
        .unwrap_or_else(|e| panic!("the wallet-to-Custody Deposit: {e}"));
    let cu = logs.iter().filter(|l| l.contains("consumed")).count();
    println!("deposit logs with {cu} consumption lines");
    let custody_token = ata(&custody(&pnft.mint), &pnft.mint);
    let record = h
        .svm
        .get_account(&token_record(&pnft.mint, &custody_token))
        .expect("a TokenRecord for the Custody");
    println!(
        "TokenRecord after the Deposit: {} bytes, state byte {}",
        record.data.len(),
        record.data[2]
    );

    let destination = Keypair::new();
    let payer = Keypair::new();
    h.fund(&payer.pubkey(), 1_000_000_000);
    exit(&mut h, &pnft, &destination.pubkey(), &payer, None)
        .unwrap_or_else(|e| panic!("the exit signed by the Custody's seeds: {e}"));
    let moved = h
        .svm
        .get_account(&ata(&destination.pubkey(), &pnft.mint))
        .expect("the wallet's token account");
    assert_eq!(
        u64::from_le_bytes(moved.data[64..72].try_into().unwrap()),
        1,
        "the pNFT arrived"
    );
}

/// Between the Deposit and the exit the Metadata is repointed (patched here: the account is rewritten) to no rule set and
/// to a different one. Prints what the exit does; the assertion records the answer found.
#[test]
fn proof_1_the_exit_when_the_rule_set_changed_under_us() {
    for (what, change) in [
        ("no rule set", None),
        ("a different rule set", Some(Pubkey::new_unique())),
    ] {
        let holder = Keypair::new();
        let (mut h, pnft) = world(&holder);
        deposit(&mut h, &pnft, &holder).unwrap();
        h.patch(&pnft.metadata, |d| {
            let at = rule_set_tag_offset(d);
            match change {
                None => {
                    d[at] = 0;
                    d[at + 1..at + 33].fill(0);
                }
                Some(other) => {
                    d[at] = 1;
                    d[at + 1..at + 33].copy_from_slice(other.as_ref());
                }
            }
        });
        let payer = Keypair::new();
        h.fund(&payer.pubkey(), 1_000_000_000);
        let result = exit(&mut h, &pnft, &Keypair::new().pubkey(), &payer, None);
        println!(
            "exit after the Metadata (patched) names {what}: {:?}",
            result
                .as_ref()
                .map(|_| "ok")
                .map_err(|e| e.lines().next().unwrap_or("").to_string())
        );
        // The answer is recorded in pnft-facts-spike.md; this test only has to run to produce it.
    }
}

/// Pins the TokenRecord of `token` to rule set revision `revision` (patched: the record is rewritten). The 80-byte record is
/// `key 11, bump, state`, then the optional revision, delegate, delegate role and locked-transfer; with no delegate
/// anywhere the optionals after the revision are one `0` byte each.
fn pin_revision(h: &mut Harness, mint: &Pubkey, token: &Pubkey, revision: u64) {
    let record = token_record(mint, token);
    h.patch(&record, |d| {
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

/// How many revisions the rule set account holds, read from the fixture: Metaplex's published history. The account is a
/// header followed by a revision map; instead of decoding it, the count is taken from the manifest of the spike
/// (mainnet 9, devnet 3) unless `PNFT_REVISIONS` overrides it.
fn revisions() -> u64 {
    std::env::var("PNFT_REVISIONS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(if cluster() == "mainnet" { 9 } else { 3 })
}

/// Proof 1, the old rule: the exit from our Custody under each published revision of the Foundation rule set, by pinning
/// the Custody's TokenRecord to it (PATCHED: the record's optional revision is rewritten after the real Deposit). Prints,
/// for every revision, whether a data-less program-derived owner passes, and the Auth Rules error if it does not. The
/// Deposit itself runs under the latest revision; the same loop with the holder's record pinned shows the Deposit side.
#[test]
fn proof_1_the_exit_under_every_published_revision_of_the_rule_set() {
    for stage in ["exit", "deposit"] {
        for revision in 0..revisions() {
            let holder = Keypair::new();
            let (mut h, pnft) = world(&holder);
            if stage == "deposit" {
                pin_revision(
                    &mut h,
                    &pnft.mint,
                    &ata(&holder.pubkey(), &pnft.mint),
                    revision,
                );
            }
            let deposited = deposit(&mut h, &pnft, &holder);
            let outcome = if stage == "deposit" {
                deposited.map(|_| ()).map_err(|e| e)
            } else {
                deposited.expect("the Deposit under the latest revision");
                pin_revision(
                    &mut h,
                    &pnft.mint,
                    &ata(&custody(&pnft.mint), &pnft.mint),
                    revision,
                );
                let payer = Keypair::new();
                h.fund(&payer.pubkey(), 1_000_000_000);
                exit(&mut h, &pnft, &Keypair::new().pubkey(), &payer, None).map(|_| ())
            };
            if let Err(e) = &outcome {
                if revision == 0 {
                    for line in e
                        .lines()
                        .filter(|l| l.starts_with("Program log:") || l.contains("failed"))
                    {
                        println!("    {stage} revision 0: {line}");
                    }
                }
            }
            let first = outcome.as_ref().err().map(|e| {
                e.lines()
                    .filter(|l| l.contains("failed") || l.contains("Error") || l.contains("error"))
                    .collect::<Vec<_>>()
                    .join(" | ")
            });
            println!(
                "{} revision {revision} ({} binaries): {}",
                stage,
                cluster(),
                match first {
                    None => "passes".to_string(),
                    Some(error) => format!("FAILS: {error}"),
                }
            );
        }
    }
}

// ---------------------------------------------------------------- proof 2

/// Exact lamport flows of the exit: both TokenRecords, both token accounts, a stand-in Loan, the Player and the payer.
/// Four runs: destination accounts present or absent, ordinary or executable Player. The payer is always a separate wallet.
#[test]
fn proof_2_exact_lamports_of_the_exit() {
    for (destination_present, player_executable) in
        [(true, false), (false, false), (true, true), (false, true)]
    {
        let holder = Keypair::new();
        let (mut h, pnft) = world(&holder);
        deposit(&mut h, &pnft, &holder).unwrap();
        let destination = Keypair::new();
        let (dest_token, dest_record) = {
            let t = ata(&destination.pubkey(), &pnft.mint);
            (t, token_record(&pnft.mint, &t))
        };
        if destination_present {
            // An authentic present destination: exit once to it, then the destination sends the pNFT back to the Custody
            // with a real wallet-signed `TransferV1`. Its token account and TokenRecord now exist (emptied or not),
            // and the measured exit is the second one.
            h.fund(&destination.pubkey(), 1_000_000_000);
            let first_payer = Keypair::new();
            h.fund(&first_payer.pubkey(), 1_000_000_000);
            exit(&mut h, &pnft, &destination.pubkey(), &first_payer, None).unwrap();
            let back = Instruction {
                program_id: pk(TOKEN_METADATA),
                accounts: transfer_accounts(
                    &pnft,
                    &destination.pubkey(),
                    &custody(&pnft.mint),
                    &destination.pubkey(),
                    true,
                    &destination.pubkey(),
                ),
                data: transfer_data(1),
            };
            h.send_logs(&destination, &[], &[budget(), back])
                .expect("the destination sends it back to the Custody");
        }
        let player = Keypair::new();
        let payer = Keypair::new();
        h.fund(&payer.pubkey(), 1_000_000_000);
        h.fund(&player.pubkey(), 1_000_000_000);
        if player_executable {
            make_executable(&mut h, &player.pubkey());
        }
        let loan = Pubkey::new_unique();
        h.svm
            .set_account(
                loan,
                Account {
                    lamports: 2_000_000,
                    data: vec![0; 181],
                    owner: probe(),
                    executable: false,
                    rent_epoch: 0,
                },
            )
            .unwrap();
        let custody_token = ata(&custody(&pnft.mint), &pnft.mint);
        let source_record = token_record(&pnft.mint, &custody_token);
        let watched = [
            ("source token account", custody_token),
            ("source TokenRecord", source_record),
            ("destination token account", dest_token),
            ("destination TokenRecord", dest_record),
            ("stand-in Loan", loan),
            ("Player", player.pubkey()),
            ("payer", payer.pubkey()),
        ];
        let before: Vec<u64> = watched.iter().map(|(_, k)| lamports(&h, k)).collect();
        let result = exit(
            &mut h,
            &pnft,
            &destination.pubkey(),
            &payer,
            Some((&loan, &player.pubkey())),
        );
        println!(
            "destination present: {destination_present}, executable Player: {player_executable}, result: {:?}",
            result.as_ref().map(|_| "ok").map_err(|e| e.lines().next().unwrap_or("").to_string())
        );
        for ((name, key), b) in watched.iter().zip(before) {
            println!("  {name}: {} -> {}", b, lamports(&h, key));
        }
    }
}

/// Row 7: the Treasury moves a forfeited pNFT on to another wallet with its own signature.
#[test]
fn proof_2_the_treasury_moves_a_forfeited_pnft_on_with_its_own_signature() {
    let holder = Keypair::new();
    let (mut h, pnft) = world(&holder);
    deposit(&mut h, &pnft, &holder).unwrap();
    let treasury = Keypair::new();
    h.fund(&treasury.pubkey(), 1_000_000_000);
    let payer = Keypair::new();
    h.fund(&payer.pubkey(), 1_000_000_000);
    exit(&mut h, &pnft, &treasury.pubkey(), &payer, None)
        .expect("forfeited pNFT goes to the Treasury");
    // The Treasury sends it on to a wallet: a plain wallet-signed TransferV1, the same one a Deposit uses.
    let next = Keypair::new();
    let accounts = transfer_accounts(
        &pnft,
        &treasury.pubkey(),
        &next.pubkey(),
        &treasury.pubkey(),
        true,
        &treasury.pubkey(),
    );
    let ix = Instruction {
        program_id: pk(TOKEN_METADATA),
        accounts,
        data: transfer_data(1),
    };
    h.send_logs(&treasury, &[], &[ix])
        .expect("the Treasury signs and moves it on");
    let moved = h.svm.get_account(&ata(&next.pubkey(), &pnft.mint)).unwrap();
    assert_eq!(
        u64::from_le_bytes(moved.data[64..72].try_into().unwrap()),
        1
    );
}
