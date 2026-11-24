//! A tested reader for the latest revision number of a Metaplex Auth Rules rule set account (ticket 34, tickets 35 and 36
//! use it to compare a cluster's configured number with the chain's).
//!
//! Layout, read from the two real rule set accounts in `fixtures/pnft/` (devnet: 4,837 bytes, 3 revisions; mainnet:
//! 19,001 bytes, 9 revisions): byte 0 is the key (1); bytes 1..9 are a little-endian `u64`, the offset of the revision map;
//! the revisions themselves sit between byte 9 and that offset; at the offset the map is the key byte (1), a little-endian
//! `u32` count N, then N little-endian `u64` offsets, one per revision, ascending, the first being 9. The latest revision
//! number is N - 1 (revisions are numbered from 0).
mod common;

use common::*;

/// The number of the latest revision in a rule set account's data, or why the data is not a rule set this reader knows.
pub fn latest_rule_set_revision(data: &[u8]) -> Result<u64, &'static str> {
    if data.len() < 9 || data[0] != 1 {
        return Err("not a rule set account: wrong key or too short");
    }
    let map = u64::from_le_bytes(data[1..9].try_into().unwrap()) as usize;
    let map_data = data
        .get(map..)
        .ok_or("the revision map is past the end of the account")?;
    if map_data.len() < 5 || map_data[0] != 1 {
        return Err("the revision map has the wrong key or is cut short");
    }
    let count = u32::from_le_bytes(map_data[1..5].try_into().unwrap()) as usize;
    if count == 0 || map_data.len() != 5 + 8 * count {
        return Err("the revision map's length does not match its count");
    }
    let mut last = None;
    for i in 0..count {
        let at = u64::from_le_bytes(map_data[5 + 8 * i..13 + 8 * i].try_into().unwrap()) as usize;
        if at < 9 || at >= map || last.is_some_and(|l| at <= l) {
            return Err("the revision offsets are not ascending inside the account");
        }
        if i == 0 && at != 9 {
            return Err("the first revision does not start at byte 9");
        }
        last = Some(at);
    }
    Ok(count as u64 - 1)
}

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
    assert!(latest_rule_set_revision(&[]).is_err());
    let mut wrong_key = good.clone();
    wrong_key[0] = 2;
    assert!(latest_rule_set_revision(&wrong_key).is_err());
    let mut past_end = good.clone();
    past_end[1..9].copy_from_slice(&(good.len() as u64 + 1).to_le_bytes());
    assert!(latest_rule_set_revision(&past_end).is_err());
    let cut = &good[..good.len() - 1];
    assert!(
        latest_rule_set_revision(cut).is_err(),
        "the map is cut short"
    );
    let mut descending = good.clone();
    let map = u64::from_le_bytes(good[1..9].try_into().unwrap()) as usize;
    descending[map + 5 + 8..map + 5 + 16].copy_from_slice(&5u64.to_le_bytes());
    assert!(latest_rule_set_revision(&descending).is_err());
}
