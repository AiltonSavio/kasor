//! The Vault's pack message for a program-owned buyer, as devnet signed it (`tests/fixtures/pack-messages.json`,
//! written by `apps/web/scripts/check-room-pack-message.ts`).
use anchor_lang::{error::Error, prelude::Pubkey};
use base64::Engine;
use kasor_rooms::pack_message::{is_pack_memo, parse_pack_message, PACK_MEMO_MAX};
use std::str::FromStr;

fn fixture() -> Vec<(serde_json::Value, Vec<u8>)> {
    let raw = std::fs::read_to_string(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/tests/fixtures/pack-messages.json"
    ))
    .expect("the fixture");
    let json: serde_json::Value = serde_json::from_str(&raw).expect("json");
    json["packs"]
        .as_array()
        .expect("packs")
        .iter()
        .map(|pack| {
            let tx = base64::engine::general_purpose::STANDARD
                .decode(pack["transaction"].as_str().expect("a transaction"))
                .expect("base64");
            (pack.clone(), tx[1 + 2 * 64..].to_vec())
        })
        .collect()
}

fn key(value: &serde_json::Value) -> Pubkey {
    Pubkey::from_str(value.as_str().expect("an address")).expect("an address")
}

fn refusal(message: &[u8], case: &str) -> String {
    match parse_pack_message(message) {
        Ok(_) => panic!("{case}: accepted"),
        Err(Error::AnchorError(error)) => error.error_name,
        Err(other) => panic!("{case}: not a room error: {other:?}"),
    }
}

#[test]
fn reads_the_buyer_the_price_the_treasury_and_the_long_memo_of_both_machines() {
    let packs = fixture();
    assert_eq!(packs.len(), 2);
    for (pack, message) in &packs {
        let read = parse_pack_message(message).expect("a pack message");
        assert_eq!(read.fee_payer, key(&pack["feePayer"]));
        assert_eq!(read.requester, key(&pack["buyer"]));
        assert_eq!(read.source, key(&pack["source"]));
        assert_eq!(read.mint, key(&pack["mint"]));
        assert_eq!(read.destination, key(&pack["treasury"]));
        assert_eq!(read.amount, pack["price"].as_u64().expect("a price"));
        assert_eq!(
            read.memo,
            pack["payMemo"].as_str().expect("payMemo").as_bytes()
        );
        assert!(read.memo.len() <= PACK_MEMO_MAX);
    }
}

#[test]
fn refuses_any_message_that_is_not_exactly_a_pack_payment() {
    let (_, real) = fixture().remove(0);
    let mut longer = real.clone();
    longer.push(0);
    assert_eq!(refusal(&longer, "a trailing byte"), "PackMalformed");
    assert_eq!(
        refusal(&real[..real.len() - 1], "cut short"),
        "PackMalformed"
    );
    let mut versioned = real.clone();
    versioned.insert(0, 0x80);
    assert_eq!(refusal(&versioned, "a versioned message"), "PackMalformed");
    let memo_at = real.windows(3).position(|w| w == b"cc-").expect("the memo");
    let mut memo = real.clone();
    memo[memo_at + 3] = b'Z';
    assert_eq!(
        refusal(&memo, "a memo that is not a pack memo"),
        "PackMalformed"
    );
    let transfer_at = real.len() - 12 - 10;
    assert_eq!(real[transfer_at], 12, "transferChecked");
    let mut decimals = real.clone();
    decimals[transfer_at + 9] = 9;
    assert_eq!(
        refusal(&decimals, "a transfer with other decimals"),
        "PackMalformed"
    );
}

#[test]
fn a_pack_memo_is_an_id_open_a_pool_version_and_a_terms_hash() {
    let id = "cc-5f90fd5e-f32d-402e-b013-55a3aa701628";
    let hash = "5ca6f57e371cb40282a94ac96bd9b30fea3e4c6daba68dce47adcd55f31f460e";
    let ok = |memo: String| is_pack_memo(memo.as_bytes());
    assert!(ok(format!("{id}:open:v22564:c{hash}")));
    assert!(ok(format!("{id}:open:v1:c{hash}")));
    assert!(ok(format!("{id}:open:v1234567890:c{hash}")));
    assert!(!ok(format!("{id}:open")), "the memo before December 2026");
    assert!(!ok(format!("{id}:open:v:c{hash}")));
    assert!(!ok(format!("{id}:open:v12345678901:c{hash}")));
    assert!(!ok(format!("{id}:open:v22564:c{}", &hash[1..])));
    assert!(!ok(format!("{id}:open:v22564:c{}", hash.to_uppercase())));
    assert!(!ok(format!("{id}:open:v22564:c{hash}:more")));
    assert!(!ok(format!("{id}:gift:v22564:c{hash}")));
    assert!(!ok(format!("jupiter-{}:open:v22564:c{hash}", &id[3..])));
    assert!(!ok(format!("{}:open:v22564:c{hash}", id.to_uppercase())));
    assert!(format!("{id}:open:v1234567890:c{hash}").len() <= PACK_MEMO_MAX);
}
