mod common;

use common::*;
use solana_sdk::signature::{Keypair, Signature, Signer};

#[test]
fn test_signed_quote_buys_a_core_asset_back_through_the_real_cc_buyback() {
    let mut h = Harness::new();
    let seller = Keypair::new();
    h.fund(&seller.pubkey(), 1_000_000_000);
    h.place_card(&seller.pubkey());
    let seller_token = anchor_spl::associated_token::get_associated_token_address(
        &seller.pubkey(),
        &pk(USDC_MINT),
    );
    set_token_account(
        &mut h.svm,
        &seller_token,
        &pk(USDC_MINT),
        &seller.pubkey(),
        0,
    );

    let quote = h.sign_quote(&seller.pubkey(), 29_750_000, 1);
    let ixs = [
        quote.ed25519_ix.clone(),
        core_transfer(
            &pk(CARD),
            &seller.pubkey(),
            &seller.pubkey(),
            &pk(DESTINATION_OWNER),
        ),
        authorize_and_pay(&quote, &seller.pubkey(), &seller_token),
    ];
    h.send(&seller, &[], &ixs).unwrap();

    assert_eq!(h.token_balance(&seller_token), 29_750_000);
    assert_eq!(h.card_owner(), pk(DESTINATION_OWNER));
    assert!(
        h.svm.get_account(&quote.marker).is_some(),
        "quote marker records the spent quote"
    );
}

#[test]
fn a_quote_cannot_be_spent_twice() {
    let mut h = Harness::new();
    let seller = Keypair::new();
    h.fund(&seller.pubkey(), 1_000_000_000);
    h.place_card(&seller.pubkey());
    let seller_token = anchor_spl::associated_token::get_associated_token_address(
        &seller.pubkey(),
        &pk(USDC_MINT),
    );
    set_token_account(
        &mut h.svm,
        &seller_token,
        &pk(USDC_MINT),
        &seller.pubkey(),
        0,
    );
    let quote = h.sign_quote(&seller.pubkey(), 29_750_000, 2);
    let ixs = [
        quote.ed25519_ix.clone(),
        core_transfer(
            &pk(CARD),
            &seller.pubkey(),
            &seller.pubkey(),
            &pk(DESTINATION_OWNER),
        ),
        authorize_and_pay(&quote, &seller.pubkey(), &seller_token),
    ];
    h.send(&seller, &[], &ixs).unwrap();
    h.place_card(&seller.pubkey());
    let error = h
        .send_logs(&seller, &[], &ixs)
        .expect_err("replayed quote must fail");
    assert!(error.contains("QuoteAlreadyUsed"), "{error}");
    assert_eq!(h.token_balance(&seller_token), 29_750_000);
}

#[test]
fn the_two_real_quote_fixtures_parse_and_verify() {
    let policy = read_account("policy");
    let policy_signer = &policy.data[SIGNER_OFFSET..SIGNER_OFFSET + 32];
    for name in ["quote-stepA-wallet-B", "quote-stepB-custody-pda"] {
        let path = fixtures_dir().join("quotes").join(format!("{name}.json"));
        let fixture: serde_json::Value =
            serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
        let q = &fixture["response"]["quote"];
        let text = |v: &serde_json::Value| v.as_str().unwrap().to_string();
        let number = |v: &serde_json::Value| text(v).parse::<u64>().unwrap();
        let seller = pk(fixture["request"]["playerAddress"].as_str().unwrap());
        let asset = pk(fixture["request"]["nftAddress"].as_str().unwrap());
        let digest = quote_digest(
            &seller,
            &asset,
            &pk(&text(&q["destinationOwner"])),
            number(&q["price"]),
            q["expiresAt"].as_i64().unwrap(),
            number(&q["quoteId"]),
            &text(&q["memo"]),
        );
        assert_eq!(q["paymentMint"].as_str().unwrap(), USDC_MINT);

        use base64::{engine::general_purpose::STANDARD, Engine};
        let ix = STANDARD
            .decode(q["ed25519Instruction"]["data"].as_str().unwrap())
            .unwrap();
        assert_eq!(ix.len(), 144);
        assert_eq!(ix[0], 1, "one signature");
        let u16_at = |at: usize| u16::from_le_bytes([ix[at], ix[at + 1]]);
        assert_eq!(
            [u16_at(4), u16_at(8), u16_at(14)],
            [u16::MAX; 3],
            "references point into the instruction itself"
        );
        let (signature, public_key, message) = (
            &ix[u16_at(2) as usize..][..64],
            &ix[u16_at(6) as usize..][..32],
            &ix[u16_at(10) as usize..][..u16_at(12) as usize],
        );
        assert_eq!(message, digest, "signed message is the SHA-256 preimage");
        assert_eq!(
            public_key, policy_signer,
            "signer is the key in the policy account"
        );
        assert!(
            Signature::try_from(signature)
                .unwrap()
                .verify(public_key, message),
            "signature verifies"
        );
        let marker = anchor_lang::prelude::Pubkey::find_program_address(
            &[b"quote", &digest],
            &pk(CC_PROGRAM),
        )
        .0;
        assert_eq!(marker.to_string(), text(&q["quoteMarker"]));
    }
}

/// The rent the tests count is what the VM charges: mainnet's current rate. If LiteSVM's mainnet features move to
/// another SIMD-0437 step, this fails first and names the constants to change.
#[test]
fn the_rent_constants_are_what_the_vm_charges() {
    let h = Harness::new();
    assert_eq!(
        (
            h.svm.minimum_balance_for_rent_exemption(165),
            h.svm.minimum_balance_for_rent_exemption(80)
        ),
        (TOKEN_ACCOUNT_RENT, NEW_RECORD_RENT),
        "a token account and a TokenRecord: update TOKEN_ACCOUNT_RENT and NEW_RECORD_RENT in tests/common/pnft.rs"
    );
}
