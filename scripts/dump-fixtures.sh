#!/usr/bin/env bash
# Dumps the real devnet programs and accounts the LiteSVM harness loads. Needs the Solana CLI and network access.
set -euo pipefail
cd "$(dirname "$0")/../programs/card_margin/tests/fixtures"
mkdir -p programs accounts
URL=${SOLANA_URL:-https://api.devnet.solana.com}
dump_program() { solana program dump --url "$URL" "$1" "programs/$2.so"; }
dump_account() { solana account --url "$URL" --output json --output-file "accounts/$2.json" "$1" >/dev/null; }
dump_program CcBuyM7sDhedBGLZxivBvgZVdqzrQAG66KYHgnTTEpLF cc_buyback
dump_program CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d mpl_core
dump_account 6UjEiB4XzrFmxxfzchy95Vygaeo11uvstBYJTqDTbHjq policy
dump_account CCryptUfeFSZ3Fgc9FLeKrhLVAP67FSqi1GuVoj9CRac collection
dump_account G4ZGEWM4VQHczEQ6Ce3QMVvvUW6maED16nLjCct4E5vD card
dump_account 9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq lane_treasury
dump_account Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr usdc_mint
dump_account HypwMQDGznHy2h3mTwkTAViCnT11TxAFti1dpWeV4Vyk rent_vault
