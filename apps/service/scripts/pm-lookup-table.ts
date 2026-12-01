// Our pm-AMM market table (ticket 46): the lookup table a Draw that carries a bet also looks addresses up in, so the borrow and
// the bet fit in one transaction. Its address is `PM_LOOKUP_TABLE` for the Attestor and the web server. Without `--send` each
// command prints its plan and changes nothing.
//   RPC_URL=<cluster> PM_CREATOR_KEY=creator.json pnpm pm-lookup-table devnet|mainnet create [--send]
//   RPC_URL=<cluster> PM_CREATOR_KEY=creator.json PM_LOOKUP_TABLE=<table> pnpm pm-lookup-table devnet|mainnet add <market> [--send]
// The RPC must answer with the named cluster's genesis hash, and mainnet needs PM_AUTHORIZE_MAINNET=yes, as for pm-market.cjs.
// The creator key pays and stays the table's authority: unlike our pNFT table it is not frozen, because every new market is
// added to it. Entries are only ever appended, so a Draw already signed keeps resolving to the same addresses. `add` also
// creates the market's two fee accounts (the DAO's and the creator's USDC accounts) when missing: the Attestor bundles a bet
// only on a market whose fee accounts exist.
import {
  buildSignedTransaction,
  decodePmMarket,
  getCreateLookupTableInstructions,
  PM_AMM_PROGRAM_ADDRESS,
  PM_PROTOCOL_DAO,
} from "@card-margin/sdk";
import {
  type Address,
  address,
  fetchEncodedAccount,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  type Instruction,
} from "@solana/kit";
import {
  fetchAddressLookupTable,
  getExtendLookupTableInstruction,
} from "@solana-program/address-lookup-table";
import { getCreateAssociatedTokenIdempotentInstructionAsync } from "@solana-program/token";
import { marketTableAdditions } from "../src/pm-swap";
import { RPC, rpc, signerFrom } from "./devnet";

const [network, command, market] = process.argv.slice(2).filter((a) => a !== "--send");
const send = process.argv.includes("--send");
const need = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
};
if (
  !(network === "devnet" || network === "mainnet") ||
  !(command === "create" || (command === "add" && market))
)
  throw new Error("Usage: pm-lookup-table devnet|mainnet create | add <market> [--send]");
if (network === "mainnet" && process.env.PM_AUTHORIZE_MAINNET !== "yes")
  throw new Error("Set PM_AUTHORIZE_MAINNET=yes for an authorized mainnet operation.");
const GENESIS = {
  devnet: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
  mainnet: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d",
} as const;
if ((await rpc.getGenesisHash().send()) !== GENESIS[network])
  throw new Error(`${new URL(RPC).host} is not ${network}: set RPC_URL to a ${network} endpoint`);

const creator = await signerFrom(need("PM_CREATOR_KEY"));
const host = new URL(RPC).host;

async function sendAll(instructions: Instruction[]) {
  const lifetime = (await rpc.getLatestBlockhash({ commitment: "confirmed" }).send()).value;
  const transaction = await buildSignedTransaction({ feePayer: creator, instructions, blockhash: lifetime });
  const signature = getSignatureFromTransaction(transaction);
  console.log(`Sent ${signature}`);
  await rpc
    .sendTransaction(getBase64EncodedWireTransaction(transaction), {
      encoding: "base64",
      preflightCommitment: "confirmed",
    })
    .send();
  for (let i = 0; i < 90; i++) {
    const [status] = (await rpc.getSignatureStatuses([signature]).send()).value;
    if (status?.err) throw new Error(`transaction ${signature} failed: ${JSON.stringify(status.err)}`);
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized")
      return signature;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error(`transaction ${signature} was not confirmed: check it before running this again`);
}

if (command === "create") {
  // a slot well behind the finalized one, so every node the RPC answers from still holds it in its slot hashes
  const recentSlot = (await rpc.getSlot({ commitment: "finalized" }).send()) - 40n;
  const { lookupTable, instructions } = await getCreateLookupTableInstructions({
    authority: creator,
    payer: creator,
    recentSlot,
    addresses: [],
  });
  console.log(`An empty market table ${lookupTable} on ${host}, authority ${creator.address}`);
  if (!send) {
    console.log("Not sent: add --send to create it.");
    process.exit(0);
  }
  await sendAll(instructions);
  console.log(
    `Set PM_LOOKUP_TABLE=${lookupTable} for the Attestor and the web server, then add each market.`,
  );
} else {
  const table = address(need("PM_LOOKUP_TABLE"));
  const at = address(market as string);
  const account = await fetchEncodedAccount(rpc, at, { commitment: "confirmed" });
  if (!account.exists || account.programAddress !== PM_AMM_PROGRAM_ADDRESS)
    throw new Error(`${at} is not a pm-AMM market on ${host}`);
  const decoded = decodePmMarket(at, new Uint8Array(account.data));
  if (decoded.authority !== creator.address)
    throw new Error(`${at} was created by ${decoded.authority}, not this key`);
  const held = (await fetchAddressLookupTable(rpc, table, { commitment: "confirmed" })).data.addresses;
  const additions = await marketTableAdditions(decoded, held);
  const feeAccounts = await Promise.all(
    [PM_PROTOCOL_DAO, decoded.authority].map((owner: Address) =>
      getCreateAssociatedTokenIdempotentInstructionAsync({
        payer: creator,
        owner,
        mint: decoded.collateralMint,
      }),
    ),
  );
  console.log(
    `Market ${at}: ${additions.length} of its 6 addresses to add to ${table} (${held.length} held), and its two fee accounts made sure of`,
  );
  if (!send) {
    console.log("Not sent: add --send to add them.");
    process.exit(0);
  }
  const extend = additions.length
    ? [
        getExtendLookupTableInstruction({
          address: table,
          authority: creator,
          payer: creator,
          addresses: additions,
        }),
      ]
    : [];
  await sendAll([...feeAccounts, ...extend]);
  console.log("Added. A Draw can carry a bet on this market from the next finalized slot.");
}
