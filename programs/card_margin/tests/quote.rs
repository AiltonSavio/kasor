mod common;

use anchor_lang::prelude::Pubkey;
use base64::{engine::general_purpose::STANDARD, Engine};
use card_margin::quote::{parse_ed25519_data, quote_digest, QuoteArgs};
use common::*;

fn text(v: &serde_json::Value) -> String {
    v.as_str().unwrap().to_string()
}

#[test]
fn the_two_real_quote_fixtures_pass_the_programs_parser_and_hash() {
    let policy = read_account("policy");
    let signer = &policy.data[SIGNER_OFFSET..SIGNER_OFFSET + 32];
    for name in ["quote-stepA-wallet-B", "quote-stepB-custody-pda"] {
        let path = fixtures_dir().join("quotes").join(format!("{name}.json"));
        let fixture: serde_json::Value =
            serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
        let q = &fixture["response"]["quote"];
        let quote = QuoteArgs {
            price: text(&q["price"]).parse().unwrap(),
            expires_at: q["expiresAt"].as_i64().unwrap(),
            quote_id: text(&q["quoteId"]).parse().unwrap(),
            destination_owner: pk(&text(&q["destinationOwner"])),
            memo: text(&q["memo"]),
        };
        let digest = quote_digest(
            &pk(CC_PROGRAM),
            &pk(fixture["request"]["playerAddress"].as_str().unwrap()),
            &pk(fixture["request"]["nftAddress"].as_str().unwrap()),
            &pk(&text(&q["paymentMint"])),
            &quote,
        );
        let data = STANDARD
            .decode(text(&q["ed25519Instruction"]["data"]))
            .unwrap();
        let fields = parse_ed25519_data(&data).unwrap();
        assert_eq!(
            fields.message, digest,
            "{name}: the signed message is the rebuilt hash"
        );
        assert_eq!(
            fields.public_key, signer,
            "{name}: the signer is policy[72..104]"
        );
    }
}

fn standard() -> Vec<u8> {
    Ed25519Spec::standard(Pubkey::new_unique(), [1; 64], vec![2; 32])
        .instruction()
        .data
}

fn rejects(data: &[u8], reason: &str, what: &str) {
    let error = parse_ed25519_data(data)
        .err()
        .unwrap_or_else(|| panic!("{what}: accepted"));
    assert!(
        error.to_string().contains(reason),
        "{what}: expected {reason}, got {error}"
    );
}

#[test]
fn the_parser_accepts_the_layout_collector_crypt_uses() {
    let fields = parse_ed25519_data(&standard()).unwrap();
    assert_eq!(fields.message, [2; 32]);
}

#[test]
fn the_parser_refuses_every_malformed_instruction() {
    let set = |data: &mut Vec<u8>, field: usize, value: u16| {
        data[2 + 2 * field..4 + 2 * field].copy_from_slice(&value.to_le_bytes());
    };
    for field in [1usize, 3, 6] {
        for index in [0u16, 1, u16::MAX - 1] {
            let mut data = standard();
            set(&mut data, field, index);
            rejects(
                &data,
                "reads its signature, key or message from another instruction",
                "another index",
            );
        }
    }
    let mut data = standard();
    data[0] = 0;
    rejects(&data, "exactly one signature", "no signature");
    data[0] = 2;
    rejects(&data, "exactly one signature", "two signatures");
    for size in [0u16, 31, 33] {
        let mut data = standard();
        set(&mut data, 5, size);
        rejects(&data, "not 32 bytes", "message size");
    }
    for (field, len) in [(0usize, 64usize), (2, 32), (4, 32)] {
        let mut data = standard();
        let last_ok = (data.len() - len) as u16;
        set(&mut data, field, last_ok);
        parse_ed25519_data(&data)
            .unwrap_or_else(|_| panic!("offset {field} at the last valid place"));
        set(&mut data, field, last_ok + 1);
        rejects(&data, "past the end", "one past the end");
        set(&mut data, field, u16::MAX - 1);
        rejects(&data, "past the end", "far past the end");
    }
    rejects(
        &standard()[..15],
        "past the end",
        "too short for the offsets",
    );
    rejects(&[], "past the end", "empty");
}
