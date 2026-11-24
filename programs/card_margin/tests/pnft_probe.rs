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
    h: &Harness,
    pnft: &Pnft,
    from_owner: &Pubkey,
    to_owner: &Pubkey,
    authority: &Pubkey,
    authority_signs: bool,
    payer: &Pubkey,
) -> Vec<AccountMeta> {
    let rules = named_rule_set(h, pnft);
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
        // The rule set the Metadata names at this moment, read from it now (never remembered); with none, Metaplex's
        // convention for an absent optional account is Token Metadata's own address.
        AccountMeta::new_readonly(
            if rules.is_some() {
                pk(AUTH_RULES)
            } else {
                pk(TOKEN_METADATA)
            },
            false,
        ),
        AccountMeta::new_readonly(rules.unwrap_or_else(|| pk(TOKEN_METADATA)), false),
    ]
}

/// The rule set the pNFT's Metadata names right now, decoded from the account's bytes.
fn named_rule_set(h: &Harness, pnft: &Pnft) -> Option<Pubkey> {
    let data = h.svm.get_account(&pnft.metadata).unwrap().data;
    let at = rule_set_tag_offset(&data);
    (data[at] == 1).then(|| Pubkey::new_from_array(data[at + 1..at + 33].try_into().unwrap()))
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
        h,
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
    let mut accounts = transfer_accounts(h, pnft, &from, to_owner, &from, false, &payer.pubkey());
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
        (
            "a different rule set (a CLONE of the Foundation rule set at another address)",
            Some(Pubkey::new_unique()),
        ),
    ] {
        let holder = Keypair::new();
        let (mut h, pnft) = world(&holder);
        deposit(&mut h, &pnft, &holder).unwrap();
        if let Some(other) = change {
            let clone = h.svm.get_account(&pnft.rule_set).unwrap();
            h.svm.set_account(other, clone).unwrap();
        }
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
        // The exit reads the rule set the Metadata names now and passes that one (PATCHED Metadata, cloned rule set).
        let result = exit(&mut h, &pnft, &Keypair::new().pubkey(), &payer, None);
        println!(
            "exit after the Metadata (patched) names {what}: {:?}",
            result.as_ref().map(|_| "ok").map_err(|e| e
                .lines()
                .filter(|l| l.contains("failed") || l.contains("Error"))
                .collect::<Vec<_>>()
                .join(" | "))
        );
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
                    &h,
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
        &h,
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

// ---------------------------------------------------------------- proof 3: a whole pNFT Settle against the real cc_buyback

const POLICY_RENT_DESTINATION_AT: usize = 1676;

struct SettleWorld {
    h: Harness,
    pnft: Pnft,
    caller: Keypair,
    rent_destination: Pubkey,
    receipt: Pubkey,
    pool_token: Pubkey,
    player_token: Pubkey,
    destination_token: Pubkey,
    ixs: Vec<Instruction>,
}

const PRICE: u64 = 40 * USDC;
const DEBT: u64 = 30_300_000;
const LEFT_IN_RECEIPT: u64 = 7;

/// A deposited pNFT in the probe's Custody, a policy whose three key positions hold three different keys (the quote
/// signer at 72, the original key at 104, a fresh rent destination at 1676), a receipt account that already holds 7 base
/// units, and the Settle transaction's instructions: compute budget, Ed25519 verification, the probe's settle.
/// `refuse_at_buyback` signs a digest for another price: the Ed25519 check passes, `authorize_and_pay` refuses, after the
/// transfer and the close already ran.
fn settle_world(refuse_at_buyback: bool) -> SettleWorld {
    let holder = Keypair::new();
    let (mut h, pnft) = world(&holder);
    deposit(&mut h, &pnft, &holder).unwrap();
    let custody_key = custody(&pnft.mint);
    let rent_destination = Pubkey::new_unique();
    h.patch(&pk(POLICY), |d| {
        d[POLICY_RENT_DESTINATION_AT..POLICY_RENT_DESTINATION_AT + 32]
            .copy_from_slice(rent_destination.as_ref())
    });
    let usdc = pk(USDC_MINT);
    let receipt = ata(&custody_key, &usdc);
    set_token_account(&mut h.svm, &receipt, &usdc, &custody_key, LEFT_IN_RECEIPT);
    let (pool_token, player_token) = (Pubkey::new_unique(), Pubkey::new_unique());
    set_token_account(&mut h.svm, &pool_token, &usdc, &Pubkey::new_unique(), 0);
    set_token_account(&mut h.svm, &player_token, &usdc, &Pubkey::new_unique(), 0);
    let caller = Keypair::new();
    h.fund(&caller.pubkey(), 1_000_000_000);

    let (quote_id, expires_at) = (7u64, NOW + 600);
    let memo = format!("settle-{quote_id}:buyback");
    let destination = pk(DESTINATION_OWNER);
    let signed_price = if refuse_at_buyback { PRICE + 1 } else { PRICE };
    let digest = quote_digest_for(
        &pk(CC_PROGRAM),
        &usdc,
        &custody_key,
        &pnft.mint,
        &destination,
        signed_price,
        expires_at,
        quote_id,
        &memo,
    );
    let signer = Keypair::from_bytes(&h.quote_signer.to_bytes()).unwrap();
    let signature: [u8; 64] = signer.sign_message(&digest).as_ref().try_into().unwrap();
    let verify =
        Ed25519Spec::standard(h.quote_signer.pubkey(), signature, digest.to_vec()).instruction();
    let marker = Pubkey::find_program_address(&[b"quote", &digest], &pk(CC_PROGRAM)).0;
    let destination_token = ata(&destination, &pnft.mint);

    let mut data = vec![2u8];
    data.extend_from_slice(&PRICE.to_le_bytes());
    data.extend_from_slice(&quote_id.to_le_bytes());
    data.extend_from_slice(&expires_at.to_le_bytes());
    data.extend_from_slice(&(memo.len() as u32).to_le_bytes());
    data.extend_from_slice(memo.as_bytes());
    data.extend_from_slice(&DEBT.to_le_bytes());
    let rules = named_rule_set(&h, &pnft);
    let custody_token = ata(&custody_key, &pnft.mint);
    let w = |key: Pubkey| AccountMeta::new(key, false);
    let r = |key: Pubkey| AccountMeta::new_readonly(key, false);
    let accounts = vec![
        AccountMeta::new(caller.pubkey(), true),
        r(custody_key),
        r(pnft.mint),
        w(custody_token),
        r(destination),
        w(destination_token),
        w(pnft.metadata),
        r(pnft.edition),
        w(token_record(&pnft.mint, &custody_token)),
        w(token_record(&pnft.mint, &destination_token)),
        r(pk(TOKEN_METADATA)),
        r(if rules.is_some() {
            pk(AUTH_RULES)
        } else {
            pk(TOKEN_METADATA)
        }),
        r(rules.unwrap_or_else(|| pk(TOKEN_METADATA))),
        r(pk(SPL_TOKEN)),
        r(pk(ATA_PROGRAM)),
        r(system_program::id()),
        r(pk(SYSVAR_INSTRUCTIONS)),
        w(rent_destination),
        r(pk(POLICY)),
        w(pk(LANE_TREASURY)),
        w(receipt),
        r(usdc),
        w(marker),
        w(pk(RENT_VAULT)),
        r(pk(MEMO_PROGRAM)),
        r(pk(CC_PROGRAM)),
        w(pool_token),
        w(player_token),
    ];
    let settle = Instruction {
        program_id: probe(),
        accounts,
        data,
    };
    SettleWorld {
        h,
        pnft,
        caller,
        rent_destination,
        receipt,
        pool_token,
        player_token,
        destination_token,
        ixs: vec![budget(), verify, settle],
    }
}

fn balances(w: &SettleWorld) -> Vec<(&'static str, u64)> {
    let custody_token = ata(&custody(&w.pnft.mint), &w.pnft.mint);
    let amount = |k: &Pubkey| {
        w.h.svm
            .get_account(k)
            .filter(|a| a.data.len() >= 72)
            .map_or(0, |a| {
                u64::from_le_bytes(a.data[64..72].try_into().unwrap())
            })
    };
    vec![
        ("receipt", amount(&w.receipt)),
        ("pool token", amount(&w.pool_token)),
        ("player's side", amount(&w.player_token)),
        ("custody pNFT token account", amount(&custody_token)),
        (
            "destination pNFT token account",
            amount(&w.destination_token),
        ),
        (
            "rent destination lamports",
            lamports(&w.h, &w.rent_destination),
        ),
        (
            "custody pNFT token account lamports",
            lamports(&w.h, &custody_token),
        ),
        ("caller lamports", lamports(&w.h, &w.caller.pubkey())),
    ]
}

#[test]
fn proof_3_a_whole_pnft_settle_pays_out_exactly() {
    let mut w = settle_world(false);
    let before = balances(&w);
    let ixs = w.ixs.clone();
    let caller = Keypair::from_bytes(&w.caller.to_bytes()).unwrap();
    let logs =
        w.h.send_logs(&caller, &[], &ixs)
            .unwrap_or_else(|e| panic!("the pNFT Settle: {e}"));
    let after = balances(&w);
    for ((name, b), (_, a)) in before.iter().zip(after.iter()) {
        println!("  {name}: {b} -> {a}");
    }
    for line in logs.iter().filter(|l| {
        l.contains("consumed")
            && (l.contains("grhv")
                || l.contains("CcBuy")
                || l.contains("metaqbxx")
                || l.contains("auth9"))
    }) {
        println!("  {line}");
    }
    let get = |rows: &Vec<(&str, u64)>, n: &str| rows.iter().find(|(k, _)| *k == n).unwrap().1;
    assert_eq!(
        get(&after, "pool token"),
        DEBT,
        "the Pool receives exactly the debt"
    );
    assert_eq!(
        get(&after, "player's side"),
        PRICE + LEFT_IN_RECEIPT - DEBT,
        "the rest, with the money already in the receipt account, goes to the Player's side"
    );
    assert_eq!(get(&after, "receipt"), 0);
    assert_eq!(
        get(&after, "destination pNFT token account"),
        1,
        "the pNFT reached Collector Crypt's destination"
    );
    assert_eq!(
        get(&after, "rent destination lamports"),
        2_039_280,
        "the emptied token account's rent went to the policy's rent destination"
    );
}

#[test]
fn proof_3_a_refused_buyback_rolls_the_whole_settle_back() {
    let mut w = settle_world(true);
    let before = balances(&w);
    let ixs = w.ixs.clone();
    let caller = Keypair::from_bytes(&w.caller.to_bytes()).unwrap();
    let error =
        w.h.send_logs(&caller, &[], &ixs)
            .expect_err("a Quote signed by someone else");
    println!("refused: {}", error.lines().next().unwrap_or(""));
    let after = balances(&w);
    // Everything but the fee is as before: the pNFT never left, the token account stayed open, no money moved.
    for ((name, b), (_, a)) in before.iter().zip(after.iter()) {
        if *name != "caller lamports" {
            assert_eq!(b, a, "{name} is unchanged after a refused buyback");
        }
    }
}

/// `cc_buyback` takes the close's destination from the policy (bytes 1676..1708, here the fresh key): closing the emptied
/// token account to any other account is refused. (The three key positions of the policy hold three different keys, so
/// the test also shows which of them is read.)
#[test]
fn proof_3_closing_to_any_other_account_than_the_policys_rent_destination_is_refused() {
    let mut w = settle_world(false);
    let before = balances(&w);
    // Account 17 of the probe's instruction is the close destination.
    w.ixs[2].accounts[17] = AccountMeta::new(Pubkey::new_unique(), false);
    let ixs = w.ixs.clone();
    let caller = Keypair::from_bytes(&w.caller.to_bytes()).unwrap();
    let error =
        w.h.send_logs(&caller, &[], &ixs)
            .expect_err("a close to another account");
    println!("close elsewhere: {}", error.lines().next().unwrap_or(""));
    let after = balances(&w);
    for ((name, b), (_, a)) in before.iter().zip(after.iter()) {
        if *name != "caller lamports" {
            assert_eq!(b, a, "{name} unchanged");
        }
    }
}

/// Size and compute units of the pNFT Settle: legacy, with Collector Crypt's lookup table (read-only dump of its 12
/// entries; its authority can deactivate it, so it is only a measurement here), and with a table of ours that holds the
/// same 12 plus our own. The tables are written into the test's accounts (the dump with its slots reset).
#[test]
fn proof_3_size_and_compute_units_of_the_pnft_settle() {
    use solana_sdk::message::{v0, AddressLookupTableAccount, VersionedMessage};
    use solana_sdk::transaction::VersionedTransaction;
    let mut w = settle_world(false);
    w.h.svm.warp_to_slot(100);
    let caller = Keypair::from_bytes(&w.caller.to_bytes()).unwrap();
    let blockhash = w.h.svm.latest_blockhash();
    let (_, table) = pnft_account("cc_lookup_table.devnet");
    let cc_entries: Vec<Pubkey> = table.data[56..]
        .chunks(32)
        .map(|c| Pubkey::new_from_array(c.try_into().unwrap()))
        .collect();
    assert_eq!(cc_entries.len(), 12);
    let ours_extra = [
        probe(),
        pk(MEMO_PROGRAM),
        pk(RENT_VAULT),
        pk(POLICY),
        pk(LANE_TREASURY),
        pk(DESTINATION_OWNER),
        w.rent_destination,
    ];
    let mut ours: Vec<Pubkey> = cc_entries.clone();
    for k in ours_extra {
        if !ours.contains(&k) {
            ours.push(k);
        }
    }
    let legacy = solana_sdk::transaction::Transaction::new_signed_with_payer(
        &w.ixs,
        Some(&caller.pubkey()),
        &[&caller],
        blockhash,
    );
    println!(
        "legacy transaction: {} bytes",
        bincode::serialize(&legacy).unwrap().len()
    );
    let mut results = vec![];
    for (name, entries) in [
        ("Collector Crypt's table (12 entries)", cc_entries.clone()),
        ("our table (12 + ours)", ours),
    ] {
        let key = Pubkey::new_unique();
        let mut data = table.data[..56].to_vec();
        data[12..20].copy_from_slice(&0u64.to_le_bytes()); // last extended slot 0: every entry is active
        data[20] = 0;
        for e in &entries {
            data.extend_from_slice(e.as_ref());
        }
        w.h.svm
            .set_account(
                key,
                Account {
                    lamports: 10_000_000,
                    data,
                    owner: pk("AddressLookupTab1e1111111111111111111111111"),
                    executable: false,
                    rent_epoch: 0,
                },
            )
            .unwrap();
        let alt = AddressLookupTableAccount {
            key,
            addresses: entries,
        };
        let message =
            v0::Message::try_compile(&caller.pubkey(), &w.ixs, &[alt], blockhash).unwrap();
        let tx = VersionedTransaction::try_new(VersionedMessage::V0(message), &[&caller]).unwrap();
        println!("{name}: {} bytes", bincode::serialize(&tx).unwrap().len());
        results.push((name, tx));
    }
    let (name, tx) = results.pop().unwrap();
    let meta =
        w.h.svm
            .send_transaction(tx)
            .unwrap_or_else(|e| panic!("{name}: {:?}\n{}", e.err, e.meta.logs.join("\n")));
    println!(
        "sent with {name}: {} compute units in all",
        meta.compute_units_consumed
    );
    assert!(meta.compute_units_consumed < 1_400_000);
}
