//! The program's bounded decoders against Metaplex's own (`mpl-token-metadata`): the same accounts must decode to the
//! same facts or be refused by both.
mod common;

use anchor_lang::AnchorSerialize;
use card_margin::pnft_asset::{
    decode_metadata, decode_named_rule_set, decode_token_record, NamedRuleSet,
};
use common::*;
use mpl_token_metadata::{
    accounts::{Metadata, TokenRecord},
    types::{Key, ProgrammableConfig, TokenDelegateRole, TokenStandard, TokenState},
};

fn fixture_metadata() -> Vec<u8> {
    pnft_account("pnft_metadata.devnet").1.data
}

fn same_pubkey(
    ours: &anchor_lang::prelude::Pubkey,
    theirs: &mpl_token_metadata::accounts::Metadata,
) -> bool {
    ours.to_bytes() == theirs.mint.to_bytes()
}

/// What Metaplex says about the same bytes, in our terms.
type MetaplexFacts = (
    Metadata,
    Option<u8>,
    Option<(bool, [u8; 32])>,
    bool,
    Option<[u8; 32]>,
);

fn metaplex_metadata(data: &[u8]) -> Option<MetaplexFacts> {
    let m = Metadata::from_bytes(data).ok()?;
    let standard = m.token_standard.map(|s| s as u8);
    let collection = m
        .collection
        .as_ref()
        .map(|c| (c.verified, c.key.to_bytes()));
    let (has_config, rule_set) = match &m.programmable_config {
        Some(ProgrammableConfig::V1 { rule_set }) => (true, rule_set.map(|k| k.to_bytes())),
        None => (false, None),
    };
    Some((m, standard, collection, has_config, rule_set))
}

fn assert_same_metadata(data: &[u8], what: &str) {
    let ours = decode_metadata(data);
    let theirs = metaplex_metadata(data);
    match (ours, theirs) {
        (Some(o), Some((m, standard, collection, has_config, rule_set))) => {
            assert!(same_pubkey(&o.mint, &m), "{what}: mint");
            assert_eq!(o.token_standard, standard, "{what}: token standard");
            assert_eq!(
                o.collection.map(|(v, k)| (v, k.to_bytes())),
                collection,
                "{what}: collection"
            );
            assert_eq!(o.has_programmable_config, has_config, "{what}: config");
            assert_eq!(
                o.rule_set.map(|k| k.to_bytes()),
                rule_set,
                "{what}: rule set"
            );
            // Wherever both strict decoders accept, the lenient exit reader names the same rule set.
            assert_eq!(
                decode_named_rule_set(data),
                o.rule_set.map_or(NamedRuleSet::None, NamedRuleSet::Some),
                "{what}: the lenient reader"
            );
        }
        (None, None) => {}
        (ours, theirs) => panic!(
            "{what}: the decoders disagree: ours {:?}, Metaplex accepts {}",
            ours,
            theirs.is_some()
        ),
    }
}

#[test]
fn the_metadata_decoder_agrees_with_metaplexs_on_the_real_pnft() {
    let data = fixture_metadata();
    assert_same_metadata(&data, "the fixture");
    let ours = decode_metadata(&data).expect("the fixture decodes");
    assert_eq!(
        ours.token_standard,
        Some(TokenStandard::ProgrammableNonFungible as u8)
    );
    assert_eq!(ours.collection, Some((true, pk(PNFT_COLLECTION))));
    assert_eq!(ours.rule_set, Some(pk(FOUNDATION_RULE_SET)));
}

#[test]
fn the_metadata_decoder_agrees_with_metaplexs_on_variations() {
    let base = fixture_metadata();
    let offsets = metadata_offsets(&base);
    let rule_tag = rule_set_tag_offset(&base);
    let mut cases: Vec<(String, Vec<u8>)> = Vec::new();
    let mut vary = |name: &str, change: &dyn Fn(&mut Vec<u8>)| {
        let mut d = base.clone();
        change(&mut d);
        cases.push((name.to_string(), d));
    };
    vary("no rule set", &|d| d[rule_tag] = 0);
    vary("another rule set", &|d| {
        d[rule_tag + 1..rule_tag + 33].fill(7)
    });
    vary("collection not verified", &|d| {
        d[offsets.collection + 1] = 0
    });
    vary("collection verified flag 2", &|d| {
        d[offsets.collection + 1] = 2
    });
    vary("collection tag 2", &|d| d[offsets.collection] = 2);
    vary("no collection", &|d| {
        let at = offsets.collection;
        let tail = d[at + 34..].to_vec();
        d[at] = 0;
        d[at + 1..at + 1 + tail.len()].copy_from_slice(&tail);
        let n = d.len();
        d[at + 1 + tail.len()..n].fill(0);
    });
    vary("no edition nonce", &|d| {
        let at = offsets.edition_nonce;
        assert_eq!(d[at], 1, "the fixture has an edition nonce");
        let tail = d[at + 2..].to_vec();
        d[at] = 0;
        d[at + 1..at + 1 + tail.len()].copy_from_slice(&tail);
        let n = d.len();
        d[at + 1 + tail.len()..n].fill(0);
    });
    for method in 0..=3u8 {
        vary(&format!("uses with method {method}"), &|d| {
            let at = offsets.uses;
            let tail = d[at + 1..].to_vec();
            d[at] = 1;
            d[at + 1] = method;
            d[at + 2..at + 18].fill(3);
            let room = d.len() - (at + 18);
            d[at + 18..].copy_from_slice(&tail[..room]);
        });
    }
    vary("no token standard", &|d| {
        let at = offsets.token_standard;
        let tail = d[at + 2..].to_vec();
        d[at] = 0;
        d[at + 1..at + 1 + tail.len()].copy_from_slice(&tail);
        let n = d.len();
        d[at + 1 + tail.len()..n].fill(0);
    });
    for standard in 0..=7u8 {
        vary(&format!("token standard {standard}"), &|d| {
            d[offsets.token_standard + 1] = standard
        });
    }
    vary("config variant 1", &|d| {
        d[offsets.programmable_config + 1] = 1
    });
    vary("config absent", &|d| d[offsets.programmable_config] = 0);
    vary("config tag 2", &|d| d[offsets.programmable_config] = 2);
    vary("rule set tag 2", &|d| d[rule_tag] = 2);
    vary("uses present", &|d| {
        // The option tag of `uses` becomes Some with a use method of 1 and eighteen bytes of body: the fields after it
        // move, so rebuild the tail from the fixture's own.
        let at = offsets.uses;
        let tail = d[at + 1..].to_vec();
        d[at] = 1;
        d[at + 1] = 1;
        d[at + 2..at + 18].fill(3);
        let room = d.len() - (at + 18);
        d[at + 18..].copy_from_slice(&tail[..room]);
    });
    vary("collection details present", &|d| {
        let at = offsets.collection_details;
        let tail = d[at + 1..].to_vec();
        d[at] = 1;
        d[at + 1] = 0;
        d[at + 2..at + 10].fill(9);
        let room = d.len() - (at + 10);
        d[at + 10..].copy_from_slice(&tail[..room]);
    });
    vary("collection details variant 2", &|d| {
        let at = offsets.collection_details;
        let tail = d[at + 1..].to_vec();
        d[at] = 1;
        d[at + 1] = 2;
        d[at + 2..at + 10].fill(9);
        let room = d.len() - (at + 10);
        d[at + 10..].copy_from_slice(&tail[..room]);
    });
    for (name, data) in &cases {
        assert_same_metadata(data, name);
    }
    // The one deliberate difference: Metaplex's decoder does not look at the key byte, this one requires a Metadata's.
    let mut other_key = base.clone();
    other_key[0] = 5;
    assert!(
        decode_metadata(&other_key).is_none(),
        "another account key is refused"
    );
    // Truncations: both refuse anything cut inside the fields they read, and both accept the cut at the end of them.
    let end = rule_tag + 33;
    for len in (0..base.len()).step_by(7).chain([end - 1, end, end + 1]) {
        assert_same_metadata(&base[..len.min(base.len())], &format!("cut at {len}"));
    }
}

#[test]
fn the_metadata_decoder_bounds_what_token_metadata_itself_bounds() {
    // Token Metadata never writes a name above 32 bytes, a symbol above 10, a URI above 200 or more than five creators; a
    // longer one is refused here even though Metaplex's decoder would read it.
    let mut d = fixture_metadata();
    d[65..69].copy_from_slice(&33u32.to_le_bytes());
    assert!(decode_metadata(&d).is_none(), "a name of 33 bytes");
    let mut d = fixture_metadata();
    d[65..69].copy_from_slice(&u32::MAX.to_le_bytes());
    assert!(
        decode_metadata(&d).is_none(),
        "a length that does not fit the account"
    );
}

fn record_bytes(r: &TokenRecord, len: usize) -> Vec<u8> {
    let mut v = Vec::new();
    r.serialize(&mut v).unwrap();
    if len == 47 {
        // The older form ends before the locked-transfer field: drop its `None` tag.
        assert!(r.locked_transfer.is_none());
        v.pop();
    }
    assert!(v.len() <= len, "the record fits its form");
    v.resize(len, 0);
    v
}

fn record(
    state: TokenState,
    revision: Option<u64>,
    delegate: Option<[u8; 32]>,
    role: Option<TokenDelegateRole>,
    locked: Option<[u8; 32]>,
) -> TokenRecord {
    TokenRecord {
        key: Key::TokenRecord,
        bump: 254,
        state,
        rule_set_revision: revision,
        delegate: delegate.map(Into::into),
        delegate_role: role,
        locked_transfer: locked.map(Into::into),
    }
}

#[test]
fn the_token_record_decoder_agrees_with_metaplexs_on_both_forms() {
    let delegate = [9u8; 32];
    let locked = [5u8; 32];
    let cases = [
        (
            "no optional field",
            record(TokenState::Unlocked, None, None, None, None),
        ),
        (
            "a revision only",
            record(TokenState::Unlocked, Some(7), None, None, None),
        ),
        (
            "a revision, a delegate and its role (the revision comes first)",
            record(
                TokenState::Unlocked,
                Some(3),
                Some(delegate),
                Some(TokenDelegateRole::Sale),
                None,
            ),
        ),
        (
            "a delegate without a revision",
            record(
                TokenState::Locked,
                None,
                Some(delegate),
                Some(TokenDelegateRole::Utility),
                None,
            ),
        ),
        (
            "a locked transfer",
            record(
                TokenState::Listed,
                Some(1),
                Some(delegate),
                Some(TokenDelegateRole::LockedTransfer),
                Some(locked),
            ),
        ),
    ];
    for (what, r) in cases {
        let full = record_bytes(&r, 80);
        let facts = decode_token_record(&full).unwrap_or_else(|| panic!("{what}: 80 bytes"));
        assert_eq!(facts.state, r.state.clone() as u8, "{what}: state");
        assert_eq!(
            facts.rule_set_revision, r.rule_set_revision,
            "{what}: revision"
        );
        assert_eq!(
            facts.delegate.map(|k| k.to_bytes()),
            r.delegate.map(|k| k.to_bytes()),
            "{what}: delegate"
        );
        assert_eq!(
            facts.delegate_role,
            r.delegate_role.clone().map(|d| d as u8),
            "{what}: role"
        );
        assert_eq!(
            facts.locked_transfer.map(|k| k.to_bytes()),
            r.locked_transfer.map(|k| k.to_bytes()),
            "{what}: locked transfer"
        );
        let theirs = TokenRecord::from_bytes(&full).expect("Metaplex reads the 80-byte form");
        assert_eq!(theirs, r, "{what}: Metaplex reads what it wrote");

        // The 47-byte form has no locked-transfer field, so it is the same record without one.
        if r.locked_transfer.is_none() {
            let short = record_bytes(&r, 47);
            let facts47 = decode_token_record(&short).unwrap_or_else(|| panic!("{what}: 47 bytes"));
            assert_eq!(facts47, facts, "{what}: both forms agree");
        }
    }
}

#[test]
fn the_token_record_decoder_refuses_what_metaplex_refuses() {
    let good = record_bytes(
        &record(
            TokenState::Unlocked,
            Some(2),
            Some([4; 32]),
            Some(TokenDelegateRole::Sale),
            None,
        ),
        80,
    );
    assert!(decode_token_record(&good).is_some());
    for len in [0usize, 7, 46, 48, 79, 81] {
        let mut d = good.clone();
        d.resize(len, 0);
        assert!(decode_token_record(&d).is_none(), "a record of {len} bytes");
    }
    for (what, at, value) in [
        ("another key", 0usize, 4u8),
        ("a state of 3", 2, 3),
        ("a revision tag of 2", 3, 2),
    ] {
        let mut d = good.clone();
        d[at] = value;
        assert!(decode_token_record(&d).is_none(), "{what}");
        assert!(
            TokenRecord::from_bytes(&d).is_err() || what == "another key",
            "{what}: Metaplex agrees"
        );
    }
    // The delegate's role must be one of Metaplex's seven.
    let with_role = |role: u8| {
        let mut d = record_bytes(
            &record(
                TokenState::Unlocked,
                None,
                Some([4; 32]),
                Some(TokenDelegateRole::Sale),
                None,
            ),
            80,
        );
        // key, bump, state, revision tag, delegate tag, 32 key bytes, role tag, role
        d[3 + 1 + 1 + 32 + 1] = role;
        d
    };
    for role in 0..=6u8 {
        assert!(
            decode_token_record(&with_role(role)).is_some(),
            "role {role}"
        );
    }
    assert!(decode_token_record(&with_role(7)).is_none(), "role 7");
}

/// What the exits read: the rule set the Metadata names, tolerating what the strict decoder refuses. The cases are the
/// file the service's TypeScript reader reads too (`packages/sdk/test/fixtures/lenient-rule-set-vectors.json`), so the two
/// readers cannot disagree on any of them.
#[test]
fn the_lenient_exit_reader_finds_the_rule_set_and_tolerates_what_it_does_not_know() {
    let base = fixture_metadata();
    let offsets = metadata_offsets(&base);
    let tag = rule_set_tag_offset(&base);
    let anchor = |name: &str| match name {
        "start" => 0,
        "tokenStandard" => offsets.token_standard,
        "collection" => offsets.collection,
        "uses" => offsets.uses,
        "programmableConfig" => offsets.programmable_config,
        "ruleSetTag" => tag,
        "end" => base.len(),
        other => panic!("the vectors name an anchor this test does not know: {other}"),
    };
    let file = std::fs::read_to_string(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../packages/sdk/test/fixtures/lenient-rule-set-vectors.json"
    ))
    .expect("the shared vectors file");
    let file: serde_json::Value = serde_json::from_str(&file).unwrap();
    let vectors = file["vectors"].as_array().expect("a list of vectors");
    assert!(vectors.len() >= 12, "every shared case is read");
    for vector in vectors {
        let name = vector["name"].as_str().unwrap();
        let mut d = base.clone();
        for m in vector["mutations"].as_array().unwrap() {
            if let Some(set) = m.get("set") {
                let at = anchor(set[0].as_str().unwrap()) + set[1].as_u64().unwrap() as usize;
                d[at] = set[2].as_u64().unwrap() as u8;
            } else if let Some(cut) = m.get("truncate") {
                d.truncate(anchor(cut[0].as_str().unwrap()) + cut[1].as_u64().unwrap() as usize);
            } else if let Some(append) = m.get("append") {
                let (count, value) = (append[0].as_u64().unwrap(), append[1].as_u64().unwrap());
                d.extend(std::iter::repeat_n(value as u8, count as usize));
            } else {
                panic!("{name}: a mutation this test does not know: {m}");
            }
        }
        let expected = match vector["expected"].as_str().unwrap() {
            "foundation" => NamedRuleSet::Some(pk(FOUNDATION_RULE_SET)),
            "none" => NamedRuleSet::None,
            "unknown" => NamedRuleSet::Unknown,
            other => panic!("{name}: an expectation this test does not know: {other}"),
        };
        assert_eq!(decode_named_rule_set(&d), expected, "{name}");
        assert_eq!(
            decode_metadata(&d).is_some(),
            vector["strictDecodes"].as_bool().unwrap(),
            "{name}: whether the strict decoder reads it"
        );
    }
    assert_eq!(
        decode_metadata(&base).and_then(|m| m.rule_set),
        Some(pk(FOUNDATION_RULE_SET)),
        "the strict decoder agrees on the real Metadata"
    );

    // A `Uses` payload: a use method it knows is skipped by its width; one it does not know is "unknown" before any
    // width is assumed.
    let with_uses = |method: u8| {
        let mut d = base[..offsets.uses].to_vec();
        d.extend_from_slice(&[1, method]);
        d.extend_from_slice(&[0; 16]);
        d.extend_from_slice(&base[offsets.uses + 1..]);
        d
    };
    assert_eq!(
        decode_named_rule_set(&with_uses(2)),
        NamedRuleSet::Some(pk(FOUNDATION_RULE_SET)),
        "a use method of 2"
    );
    assert_eq!(
        decode_named_rule_set(&with_uses(3)),
        NamedRuleSet::Unknown,
        "a use method of 3"
    );
}

fn creators_offset(d: &[u8]) -> usize {
    let mut o = 65;
    for _ in 0..3 {
        o += 4 + u32::from_le_bytes(d[o..o + 4].try_into().unwrap()) as usize;
    }
    o + 2
}

/// The fixture with its creators replaced by `creators` (address, verified byte, share), the fields after them kept.
fn with_creators(base: &[u8], creators: &[([u8; 32], u8, u8)]) -> Vec<u8> {
    let at = creators_offset(base);
    let after = if base[at] == 1 {
        at + 1 + 4 + 34 * u32::from_le_bytes(base[at + 1..at + 5].try_into().unwrap()) as usize
    } else {
        at + 1
    };
    let mut d = base[..at].to_vec();
    d.push(1);
    d.extend_from_slice(&(creators.len() as u32).to_le_bytes());
    for (key, verified, share) in creators {
        d.extend_from_slice(key);
        d.push(*verified);
        d.push(*share);
    }
    d.extend_from_slice(&base[after..]);
    d
}

/// Bytes Metaplex's Borsh decoder rejects and a reader that only skips them would accept: a name, symbol or URI that is not
/// UTF-8, and a creator whose `verified` byte is neither 0 nor 1.
#[test]
fn the_metadata_decoder_refuses_invalid_utf8_and_invalid_creator_flags_as_metaplex_does() {
    let base = fixture_metadata();
    for (what, at) in [
        ("name", 69usize),
        ("symbol", 69 + 32 + 4),
        ("uri", 69 + 32 + 4 + 10 + 4),
    ] {
        let mut d = base.clone();
        d[at] = 0xFF;
        assert!(
            Metadata::from_bytes(&d).is_err(),
            "Metaplex refuses a {what} that is not UTF-8"
        );
        assert!(decode_metadata(&d).is_none(), "so does this decoder");
        assert_same_metadata(&d, what);
    }
    for verified in [0u8, 1] {
        let d = with_creators(&base, &[([3; 32], verified, 100)]);
        assert!(
            Metadata::from_bytes(&d).is_ok(),
            "creator verified byte {verified}"
        );
        assert!(
            decode_metadata(&d).is_some(),
            "creator verified byte {verified}"
        );
        assert_same_metadata(&d, "valid creators");
    }
    let d = with_creators(&base, &[([3; 32], 2, 100)]);
    assert!(
        Metadata::from_bytes(&d).is_err(),
        "Metaplex refuses a creator whose verified byte is 2"
    );
    assert!(decode_metadata(&d).is_none(), "so does this decoder");
    assert_same_metadata(&d, "an invalid creator flag");
    // The exits' lenient reader does not care.
    assert_eq!(
        decode_named_rule_set(&d),
        NamedRuleSet::Some(pk(FOUNDATION_RULE_SET))
    );
    let six = with_creators(&base, &[([3; 32], 1, 10); 6]);
    assert!(
        decode_metadata(&six).is_none(),
        "six creators, above Token Metadata's limit of five"
    );
}

/// The 47-byte TokenRecord is read by Metaplex's own reader by treating the missing last field as absent: the same bytes with
/// the locked-transfer tag appended decode, with Metaplex's client, to the facts this decoder returns for the 47 bytes.
#[test]
fn the_47_byte_token_record_agrees_with_metaplexs_reader_for_the_same_record() {
    let delegate = [9u8; 32];
    let cases = [
        record(TokenState::Unlocked, None, None, None, None),
        record(
            TokenState::Locked,
            Some(3),
            Some(delegate),
            Some(TokenDelegateRole::Sale),
            None,
        ),
        record(
            TokenState::Listed,
            Some(8),
            Some(delegate),
            Some(TokenDelegateRole::Migration),
            None,
        ),
    ];
    for r in cases {
        let short = record_bytes(&r, 47);
        let mut padded = short.clone();
        padded.push(0); // the locked-transfer tag of the 80-byte layout, absent
        let theirs = TokenRecord::from_bytes(&padded)
            .expect("Metaplex reads the record with the field absent");
        let ours = decode_token_record(&short).expect("47 bytes");
        assert_eq!(ours.state, theirs.state.clone() as u8);
        assert_eq!(ours.rule_set_revision, theirs.rule_set_revision);
        assert_eq!(
            ours.delegate.map(|k| k.to_bytes()),
            theirs.delegate.map(|k| k.to_bytes())
        );
        assert_eq!(
            ours.delegate_role,
            theirs.delegate_role.clone().map(|d| d as u8)
        );
        assert_eq!(ours.locked_transfer, None);
        assert_eq!(theirs.locked_transfer, None);
    }
}
