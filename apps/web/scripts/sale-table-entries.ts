// The addresses Kasor's sale lookup table holds on this build's network, comma-separated: what
// `pnpm create-sale-lookup-table` in apps/service takes as ADDRESSES. Reads nothing and sends nothing.
//   NEXT_PUBLIC_NETWORK=<devnet|mainnet> pnpm exec tsx scripts/sale-table-entries.ts
import { NETWORK } from "../src/lib/config";
import { SALE_TABLE_ENTRIES } from "../src/lib/saleSwap";

console.log(SALE_TABLE_ENTRIES[NETWORK].join(","));
