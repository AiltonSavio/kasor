#!/usr/bin/env bash
# Regenerates the SDK's client from the program's IDL. Run after ./scripts/build.sh.
set -euo pipefail
cd "$(dirname "$0")/.."
cp target/idl/card_margin.json packages/sdk/idl/card_margin.json
pnpm --filter @card-margin/sdk generate
