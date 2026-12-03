mod common;

use common::*;
use kasor::pnft_asset::latest_rule_set_revision;

fn account_data(file: &str) -> Vec<u8> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let path = fixtures_dir().join("pnft").join(format!("{file}.json"));
    let json: serde_json::Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
    STANDARD.decode(json["data"].as_str().unwrap()).unwrap()
}

#[test]
fn the_latest_revision_of_the_devnet_rule_set_is_2_and_of_the_mainnet_one_is_8() {
    assert_eq!(
        latest_rule_set_revision(&account_data("rule_set.devnet")),
        Ok(2)
    );
    assert_eq!(
        latest_rule_set_revision(&account_data("rule_set.mainnet")),
        Ok(8)
    );
}

#[test]
fn data_that_is_not_a_rule_set_is_refused_by_name() {
    let good = account_data("rule_set.devnet");
    assert_eq!(
        latest_rule_set_revision(&[]),
        Err("not a rule set account: wrong key or too short")
    );
    let mut wrong_key = good.clone();
    wrong_key[0] = 2;
    assert_eq!(
        latest_rule_set_revision(&wrong_key),
        Err("not a rule set account: wrong key or too short")
    );
    let mut past_end = good.clone();
    past_end[1..9].copy_from_slice(&(good.len() as u64 + 1).to_le_bytes());
    assert_eq!(
        latest_rule_set_revision(&past_end),
        Err("the revision map is past the end of the account")
    );
    let cut = &good[..good.len() - 1];
    assert_eq!(
        latest_rule_set_revision(cut),
        Err("the revision map's length does not match its count"),
        "the map is cut short"
    );
    let mut descending = good.clone();
    let map = u64::from_le_bytes(good[1..9].try_into().unwrap()) as usize;
    descending[map + 5 + 8..map + 5 + 16].copy_from_slice(&5u64.to_le_bytes());
    assert_eq!(
        latest_rule_set_revision(&descending),
        Err("the revision offsets are not ascending inside the account")
    );
}
