#!/usr/bin/env bash
# Regenerates the SDK's client from the program's IDL. Run after ./scripts/build.sh.
set -euo pipefail
cd "$(dirname "$0")/.."
cp target/idl/kasor.json packages/sdk/idl/kasor.json
pnpm --filter @kasor/sdk generate
