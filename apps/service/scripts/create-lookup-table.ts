// Our own frozen lookup table: for pNFT Cards (PNFT_LOOKUP_TABLE) or compressed Cards (COMPRESSED_LOOKUP_TABLE).
//   RPC_URL=<cluster> AUTHORITY_KEY=authority.json CC_LOOKUP_TABLE=<Collector Crypt's table> \
//   CC_RENT_VAULT=<its rent vault> [USDC_MINT=<mint>] pnpm create-pnft-lookup-table [--send]
//   ... DESTINATIONS=<address>,<address> pnpm create-compressed-lookup-table [--send]
// DESTINATIONS are the owners Collector Crypt's compressed Quotes send a Card to (a Bubblegum transfer's new owner).
// The table of a Core Card's sale built by the web server (SALE_LOOKUP_TABLE), whose addresses the web app prints:
//   RPC_URL=<cluster> AUTHORITY_KEY=authority.json \
//   ADDRESSES=$(cd ../web && NEXT_PUBLIC_NETWORK=<network> pnpm exec tsx scripts/sale-table-entries.ts) \
//   pnpm create-sale-lookup-table [--send]
import { buildSignedTransaction, decodeConfig, findConfigPda } from "@kasor/sdk";
import { type Address, address, fetchEncodedAccount } from "@solana/kit";
import { decodeAddressLookupTable, fetchAddressLookupTable } from "@solana-program/address-lookup-table";
import {
  createFrozenLookupTable,
  planCompressedTable,
  planPnftTable,
  type TableCluster,
} from "../src/pnft-table";
import { RPC, rpc, signerFrom } from "./devnet";

const kind = process.argv[2];
if (kind !== "pnft" && kind !== "compressed" && kind !== "sale")
  throw new Error("usage: create-lookup-table.ts pnft|compressed|sale [--send]");
const send = process.argv.includes("--send");
const need = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
};

const authority = await signerFrom(need("AUTHORITY_KEY"));
/** The addresses of a Card's own table: Collector Crypt's, then ours. */
async function cardTable(kind: "pnft" | "compressed"): Promise<Address[]> {
  const ccTable = address(need("CC_LOOKUP_TABLE"));
  const rentVault = address(need("CC_RENT_VAULT"));
  const collectorCryptEntries = [
    ...(await fetchAddressLookupTable(rpc, ccTable, { commitment: "confirmed" })).data.addresses,
  ];
  let usdcMint: Address;
  if (process.env.USDC_MINT) usdcMint = address(process.env.USDC_MINT);
  else {
    const [config] = await findConfigPda();
    const account = await fetchEncodedAccount(rpc, config, { commitment: "confirmed" });
    if (!account.exists) throw new Error(`the Config ${config} does not exist on ${new URL(RPC).host}`);
    usdcMint = decodeConfig(account).data.usdcMint;
  }

  const plan =
    kind === "pnft"
      ? await planPnftTable({ collectorCryptEntries, usdcMint, rentVault })
      : await planCompressedTable({
          collectorCryptEntries,
          usdcMint,
          rentVault,
          destinations: need("DESTINATIONS")
            .split(",")
            .map((a) => address(a.trim())),
        });
  console.log(
    `${plan.length} addresses (${collectorCryptEntries.length} from Collector Crypt's table ${ccTable}, then ours) on ${new URL(RPC).host}, authority ${authority.address}`,
  );
  return plan;
}

/** The sale's fixed accounts, as the web app lists them for this network. */
function saleTable(): Address[] {
  const addresses = need("ADDRESSES")
    .split(",")
    .map((a) => address(a.trim()));
  if (new Set(addresses).size !== addresses.length) throw new Error("ADDRESSES names an address twice");
  console.log(`${addresses.length} addresses on ${new URL(RPC).host}, authority ${authority.address}`);
  return addresses;
}

const plan = kind === "sale" ? saleTable() : await cardTable(kind);
const variable =
  kind === "pnft"
    ? "PNFT_LOOKUP_TABLE"
    : kind === "compressed"
      ? "COMPRESSED_LOOKUP_TABLE"
      : "SALE_LOOKUP_TABLE";
if (!send) {
  console.log("Not sent: add --send to create the table, fill it and freeze it.");
  process.exit(0);
}

const cluster: TableCluster = {
  // A table's address derives from a slot the cluster still holds in its slot hashes. The public RPC answers from nodes that
  // are not all at the same height, so a slot a node calls finalized can be unknown to the one that simulates the transaction:
  // take one well behind it.
  recentSlot: async () => (await rpc.getSlot({ commitment: "finalized" }).send()) - 40n,
  async send(instructions) {
    const lifetime = (await rpc.getLatestBlockhash({ commitment: "confirmed" }).send()).value;
    const transaction = await buildSignedTransaction({
      feePayer: authority,
      instructions,
      blockhash: lifetime,
    });
    const { getBase64EncodedWireTransaction, getSignatureFromTransaction } = await import("@solana/kit");
    const signature = getSignatureFromTransaction(transaction);
    await rpc
      .sendTransaction(getBase64EncodedWireTransaction(transaction), {
        encoding: "base64",
        preflightCommitment: "confirmed",
      })
      .send();
    for (let i = 0; i < 90; i++) {
      const [status] = (await rpc.getSignatureStatuses([signature]).send()).value;
      if (status?.err)
        throw new Error(
          `transaction ${signature} failed: ${JSON.stringify(status.err, (_, v) => (typeof v === "bigint" ? v.toString() : v))}`,
        );
      if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") return;
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
    throw new Error(`transaction ${signature} was not confirmed`);
  },
  async waitPast(slot) {
    while ((await rpc.getSlot({ commitment: "confirmed" }).send()) <= slot + 1n)
      await new Promise((resolve) => setTimeout(resolve, 500));
  },
  async read(table) {
    const account = await fetchEncodedAccount(rpc, table, { commitment: "confirmed" });
    if (!account.exists) return null;
    const { data } = decodeAddressLookupTable(account);
    return {
      addresses: [...data.addresses],
      authority: data.authority.__option === "Some" ? data.authority.value : null,
      deactivationSlot: data.deactivationSlot,
    };
  },
};

const { table } = await createFrozenLookupTable({ cluster, authority, addresses: plan });
console.log(
  `Frozen table: ${table}\nSet ${variable}=${table} ${kind === "sale" ? "for the web server" : "for the Attestor, the Bot and the web server"}.`,
);
