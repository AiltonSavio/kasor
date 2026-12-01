// Ticket 77, ADR 0007: Collector Crypt's own pack message, as `pay_pack` reads it. The fixture holds unpaid pack
// transactions Collector Crypt generated on devnet on 2026-11-30 (ticket 61), copied from apps/web/test/fixtures.
use base64::Engine;
use card_margin::pack_message::parse_pack_message;
use solana_sdk::pubkey::Pubkey;
use std::str::FromStr;

fn fixture() -> (serde_json::Value, Vec<Vec<u8>>) {
    let raw = std::fs::read_to_string(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/tests/fixtures/pack-tx-e1.json"
    ))
    .unwrap();
    let json: serde_json::Value = serde_json::from_str(&raw).unwrap();
    let messages = json["packs"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| {
            let tx = base64::engine::general_purpose::STANDARD
                .decode(p["transaction"].as_str().unwrap())
                .unwrap();
            tx[1 + 2 * 64..].to_vec()
        })
        .collect();
    (json, messages)
}

fn key(s: &serde_json::Value) -> Pubkey {
    Pubkey::from_str(s.as_str().unwrap()).unwrap()
}

#[test]
fn reads_who_asked_for_the_pack_what_it_costs_and_where_the_money_goes() {
    let (json, messages) = fixture();
    for (pack, message) in json["packs"].as_array().unwrap().iter().zip(&messages) {
        let m = parse_pack_message(message).unwrap();
        assert_eq!(m.fee_payer, key(&json["feePayer"]));
        assert_eq!(
            m.requester,
            key(&json["wallet"]),
            "the second signer is the wallet that asked for the pack"
        );
        assert_eq!(m.destination, key(&json["treasury"]));
        assert_eq!(m.amount, 50_000_000);
        assert_eq!(
            m.mint,
            Pubkey::from_str("Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr").unwrap()
        );
        assert_eq!(
            m.memo,
            format!("{}:open", pack["memo"].as_str().unwrap()).as_bytes()
        );
    }
}

#[test]
fn refuses_any_message_that_is_not_exactly_a_pack_payment() {
    let (_, messages) = fixture();
    let real = &messages[0];
    let mut longer = real.clone();
    longer.push(0);
    assert!(parse_pack_message(&longer).is_err(), "a trailing byte");
    assert!(
        parse_pack_message(&real[..real.len() - 1]).is_err(),
        "cut short"
    );
    let mut versioned = real.clone();
    versioned.insert(0, 0x80);
    assert!(
        parse_pack_message(&versioned).is_err(),
        "a versioned message"
    );
    let memo_at = real.windows(3).position(|w| w == b"cc-").unwrap();
    let mut memo = real.clone();
    memo[memo_at + 3] = b'Z';
    assert!(
        parse_pack_message(&memo).is_err(),
        "a memo that is not a pack memo"
    );
    // the transfer's ten data bytes come right before the last instruction (program, no accounts, nine bytes of data)
    let transfer_at = real.len() - 12 - 10;
    assert_eq!(real[transfer_at], 12, "transferChecked");
    let mut decimals = real.clone();
    decimals[transfer_at + 9] = 9;
    assert!(
        parse_pack_message(&decimals).is_err(),
        "a transfer with other decimals"
    );
}
