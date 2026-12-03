#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
cp target/idl/kasor.json packages/sdk/idl/kasor.json
pnpm --filter @kasor/sdk generate
