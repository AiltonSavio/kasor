use anchor_lang::error::Error;
use base64::Engine;
use kasor::errors::KasorError;
use kasor::pack_message::{is_pack_memo, parse_pack_message};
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

fn refusal(message: &[u8], case: &str) -> String {
    match parse_pack_message(message) {
        Ok(_) => panic!("{case}: accepted"),
        Err(Error::AnchorError(error)) => error.error_name,
        Err(other) => panic!("{case}: not a Kasor error: {other:?}"),
    }
}

#[test]
fn refuses_any_message_that_is_not_exactly_a_pack_payment() {
    let malformed = KasorError::PackMalformed.name();
    let (_, messages) = fixture();
    let real = &messages[0];
    let mut longer = real.clone();
    longer.push(0);
    assert_eq!(refusal(&longer, "a trailing byte"), malformed);
    assert_eq!(refusal(&real[..real.len() - 1], "cut short"), malformed);
    let mut versioned = real.clone();
    versioned.insert(0, 0x80);
    assert_eq!(refusal(&versioned, "a versioned message"), malformed);
    let memo_at = real.windows(3).position(|w| w == b"cc-").unwrap();
    let mut memo = real.clone();
    memo[memo_at + 3] = b'Z';
    assert_eq!(refusal(&memo, "a memo that is not a pack memo"), malformed);
    let transfer_at = real.len() - 12 - 10;
    assert_eq!(real[transfer_at], 12, "transferChecked");
    let mut decimals = real.clone();
    decimals[transfer_at + 9] = 9;
    assert_eq!(
        refusal(&decimals, "a transfer with other decimals"),
        malformed
    );
}

#[test]
fn a_pack_memo_accepts_either_no_terms_or_a_complete_version_and_hash() {
    let id = "cc-5f90fd5e-f32d-402e-b013-55a3aa701628";
    let hash = "5ca6f57e371cb40282a94ac96bd9b30fea3e4c6daba68dce47adcd55f31f460e";
    let ok = |memo: String| is_pack_memo(memo.as_bytes());
    assert!(ok(format!("{id}:open:v22564:c{hash}")));
    assert!(ok(format!("{id}:open:v1:c{hash}")));
    assert!(ok(format!("{id}:open:v1234567890:c{hash}")));
    assert!(ok(format!("{id}:open")));
    assert!(!ok(format!("{id}:open:")));
    assert!(!ok(format!("{id}:open:v1")));
    assert!(!ok(format!("{id}:open:vx:c{hash}")));
    assert!(!ok(format!("{id}:open:v1:c{hash}0")));
    assert!(!ok(format!("{}:open", id.to_uppercase())));
    assert!(!ok(format!("{id}:open:v:c{hash}")));
    assert!(!ok(format!("{id}:open:v12345678901:c{hash}")));
    assert!(!ok(format!("{id}:open:v22564:c{}", &hash[1..])));
    assert!(!ok(format!("{id}:open:v22564:c{}", hash.to_uppercase())));
    assert!(!ok(format!("{id}:open:v22564:c{hash}:more")));
    assert!(!ok(format!("{id}:gift:v22564:c{hash}")));
    assert!(!ok(format!("jupiter-{}:open:v22564:c{hash}", &id[3..])));
    assert!(!ok(format!("{}:open:v22564:c{hash}", id.to_uppercase())));
}
