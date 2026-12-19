// Devnet: pays for one Pack with a transaction Kasor composed, through a running Kasor server, and follows it to its Card.
// The Player is the only signer and fee payer; the Pack's memo and transfer are the ones the vault issued. Devnet has no
// swap, so a one-unit USDC transfer stands in front of the payment where the swap would be: this proves the server's side of
// one approval.
//
// The server needs PURCHASE_DB_FILE and CHECKOUT_DB_FILE of its own.
//
//   BASE_URL=http://localhost:<port> WALLET_KEY_FILE=<key file with devnet SOL and USDC> [PACK=eifootball_25] [PRICE=25] \
//     [LOOKUP_TABLE=<a devnet lookup table> | RECOMPILE=1] pnpm exec tsx scripts/check-composed-pack.ts
//
// With LOOKUP_TABLE the unit goes to another USDC account the table lists and the transaction loads it from the table,
// as a swap's accounts are loaded: it lands only when the table positions the transaction names are the chain's own.
// With RECOMPILE=1 the transaction is recompiled as Seed Vault Wallet does before it signs: a new table lists the
// payment's own accounts (the Player's USDC account, the mint, the treasury's account), and every account it lists is
// loaded from it, so the server must read the payment through the table and Collector Crypt must open it so.
import { readFileSync } from "node:fs";
import { getCreateLookupTableInstructions } from "@kasor/sdk";
import {
  type Address,
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  compressTransactionMessageUsingAddressLookupTables,
  createKeyPairSignerFromBytes,
  createTransactionMessage,
  decompileTransactionMessage,
  getBase58Decoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  getTransactionEncoder,
  partiallySignTransaction,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
} from "@solana/kit";
import {
  findAssociatedTokenPda,
  getTransferCheckedInstruction,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import { rpc, sendAndConfirm } from "../src/lib/chain";
import { tokenCheckoutApi } from "../src/lib/checkout/api";
import { composePackPayment, issuedPayment, paymentIn, sameInstruction } from "../src/lib/composedPayment";
import { NETWORK, USDC_MINT } from "../src/lib/config";
import { ripPack } from "../src/lib/flow";
import { loadLookupTables } from "../src/lib/lookupTable";
import type { AppWallet } from "../src/lib/wallet/types";
import { reporter } from "./cdp.mjs";

const { BASE_URL, WALLET_KEY_FILE, PACK = "eifootball_25", PRICE = "25" } = process.env;
if (NETWORK !== "devnet") throw new Error("This check pays a devnet Pack only.");
if (!BASE_URL || !WALLET_KEY_FILE) throw new Error("Set BASE_URL and WALLET_KEY_FILE.");

const report = reporter();
const health = await fetch(`${BASE_URL}/api/packs`).catch(() => undefined);
if (!health) throw new Error(`No Kasor server answers at ${BASE_URL}.`);

const player = await createKeyPairSignerFromBytes(
  Uint8Array.from(JSON.parse(readFileSync(WALLET_KEY_FILE, "utf8"))),
);
const plain = globalThis.fetch;
globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
  plain(
    typeof input === "string" && input.startsWith("/") ? `${BASE_URL}${input}` : input,
    init,
  )) as typeof fetch;

let signature: string | undefined;
const wallet = {
  name: "check",
  address: player.address,
  async signTransaction(bytes: Uint8Array) {
    const signed = await partiallySignTransaction([player.keyPair], getTransactionDecoder().decode(bytes));
    const out = new Uint8Array(getTransactionEncoder().encode(signed));
    signature = getBase58Decoder().decode(out.subarray(1, 65));
    return out;
  },
} as unknown as AppWallet;

// One unit of USDC from the Player's account to itself stands in front of the payment, where a swap would be.
const [usdcAccount] = await findAssociatedTokenPda({
  owner: player.address,
  tokenProgram: TOKEN_PROGRAM_ADDRESS,
  mint: USDC_MINT,
});
const TABLE = process.env.LOOKUP_TABLE ? address(process.env.LOOKUP_TABLE) : undefined;
const lookupTables = TABLE ? await loadLookupTables([TABLE]) : {};
/** The last USDC account the table lists that the Pack's own payment does not name. */
async function listedUsdcAccount(entries: Address[], payment: Set<string>): Promise<Address> {
  for (const entry of entries.toReversed()) {
    if (payment.has(entry)) continue;
    const { value } = await rpc.getAccountInfo(entry, { encoding: "jsonParsed" }).send();
    const parsed = value?.data as { parsed?: { type?: string; info?: { mint?: string } } } | undefined;
    if (parsed?.parsed?.type === "account" && parsed.parsed.info?.mint === USDC_MINT) return entry;
  }
  throw new Error("The lookup table lists no other USDC account to send the unit to.");
}
const dustTo = (destination: Address) =>
  getTransferCheckedInstruction({
    source: usdcAccount,
    mint: USDC_MINT,
    destination,
    authority: player,
    amount: 1n,
    decimals: 6,
  });
let destination = usdcAccount;

/** The vault's devnet treasury account, where a Pack's USDC goes. */
const TREASURY = address(process.env.TREASURY ?? "9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq");
const recompile = process.env.RECOMPILE === "1" ? await paymentTable() : undefined;

/** A new table listing the payment's own accounts, read back once finalized: the server reads tables at finalized. */
async function paymentTable() {
  const recentSlot = await rpc.getSlot({ commitment: "finalized" }).send();
  const entries = [usdcAccount, USDC_MINT, TREASURY];
  const { lookupTable, instructions } = await getCreateLookupTableInstructions({
    authority: player,
    payer: player,
    recentSlot,
    addresses: entries,
  });
  const { value: latest } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(player, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(latest, m),
    (m) => appendTransactionMessageInstructions(instructions, m),
  );
  const signed = await signTransactionMessageWithSigners(message);
  const created = await sendAndConfirm(new Uint8Array(getTransactionEncoder().encode(signed)));
  console.log("table", lookupTable, "created by", created);
  for (let i = 0; i < 60; i++) {
    const read = await loadLookupTables([lookupTable]).catch(() => undefined);
    if (read?.[lookupTable]?.length === entries.length)
      return { table: lookupTable, entries: read[lookupTable] };
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("The new lookup table was not finalized in a minute.");
}

/** The composed transaction as Seed Vault Wallet signs it: recompiled, every account the table lists loaded from it. */
function recompiled(bytes: Uint8Array, table: { table: Address; entries: Address[] }) {
  const message = decompileTransactionMessage(
    getCompiledTransactionMessageDecoder().decode(getTransactionDecoder().decode(bytes).messageBytes),
  );
  const compressed = compressTransactionMessageUsingAddressLookupTables(message as never, {
    [table.table]: table.entries,
  });
  return new Uint8Array(getTransactionEncoder().encode(compileTransaction(compressed as never)));
}
let paymentLoaded = 0;

// Every Pack is bought through a checkout; a destination of null keeps a sold Card's USDC as USDC.
const checkout = await tokenCheckoutApi.open({ wallet: player.address, destination: null });
let kept = false;
let lookedUp = 0;
const ripped = await ripPack(
  wallet,
  { code: PACK, price: Number(PRICE) },
  (stage) => console.log("stage", stage),
  {
    checkout: { id: checkout.session.id, kind: "public" },
    async compose(issued) {
      const named = new Set<string>(issuedPayment(issued).transfer.accounts?.map((a) => a.address));
      if (TABLE) destination = await listedUsdcAccount(lookupTables[TABLE] ?? [], named);
      const composedBytes = composePackPayment({
        issued,
        player: player.address,
        front: [dustTo(destination)],
        computeUnits: 0,
        unitPrice: 1000n,
        lookupTables,
      });
      const bytes = recompile ? recompiled(composedBytes, recompile) : composedBytes;
      const tables = recompile ? { [recompile.table]: recompile.entries } : {};
      const [theirs, ours] = [issuedPayment(issued), paymentIn(bytes, tables)];
      if (recompile) {
        // The transfer's accounts the message does not write out, counted where the chain reads them.
        const message = getCompiledTransactionMessageDecoder().decode(
          getTransactionDecoder().decode(bytes).messageBytes,
        );
        if (message.version !== 0) throw new Error("A recompiled payment is a version 0 message.");
        const transfer = message.instructions.findLast(
          (ix) => message.staticAccounts[ix.programAddressIndex] === TOKEN_PROGRAM_ADDRESS,
        );
        paymentLoaded = (transfer?.accountIndices ?? []).filter(
          (i) => i >= message.staticAccounts.length,
        ).length;
      }
      kept =
        ours.ok &&
        ours.signers.length === 1 &&
        ours.feePayer === player.address &&
        sameInstruction(theirs.memo, ours.memo, player.address) &&
        sameInstruction(theirs.transfer, ours.transfer, player.address);
      lookedUp = ours.ok ? ours.lookedUp : 0;
      console.log("composed", bytes.length, "bytes,", lookedUp, "accounts from the table");
      return bytes;
    },
  },
);

report.named("the transaction signed was the composed one, the Player its only signer", kept);
report.named(
  `the server followed the payment under the Player's signature ${signature}`,
  ripped.paymentSignature === signature,
);
if (TABLE) report.named(`the unit's destination ${destination} was loaded from the table`, lookedUp > 0);
if (recompile)
  report.named(
    `the payment's accounts were loaded from the new table ${recompile.table}, ${lookedUp} loads in all`,
    paymentLoaded === 3 && lookedUp >= 3,
  );
report.named(`the Pack opened: ${ripped.card.name} (${ripped.card.address})`, Boolean(ripped.card.address));
const landed = await rpc
  .getTransaction(signature as never, {
    commitment: "confirmed",
    maxSupportedTransactionVersion: 0,
    encoding: "json",
  })
  .send();
report.named(
  `the payment landed in slot ${landed?.slot} using ${landed?.meta?.computeUnitsConsumed} compute units`,
  landed?.meta?.err === null,
);
console.log(JSON.stringify({ purchase: ripped.purchaseId, payment: signature, card: ripped.card.address }));
process.exit(report.failed ? 1 : 0);
