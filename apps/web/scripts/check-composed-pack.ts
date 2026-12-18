// Devnet: pays for one Pack with a transaction Kasor composed, through a running Kasor server, and follows it to its Card.
// The Player is the only signer and fee payer; the Pack's memo and transfer are the ones the vault issued. Devnet has no
// swap, so a one-unit USDC transfer stands in front of the payment where the swap would be: this proves the server's side of
// one approval.
//
// The server needs PURCHASE_DB_FILE and CHECKOUT_DB_FILE of its own.
//
//   BASE_URL=http://localhost:<port> WALLET_KEY_FILE=<key file with devnet SOL and USDC> [PACK=eifootball_25] [PRICE=25] \
//     pnpm exec tsx scripts/check-composed-pack.ts
import { readFileSync } from "node:fs";
import {
  createKeyPairSignerFromBytes,
  getBase58Decoder,
  getTransactionDecoder,
  getTransactionEncoder,
  partiallySignTransaction,
} from "@solana/kit";
import {
  findAssociatedTokenPda,
  getTransferCheckedInstruction,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import { rpc } from "../src/lib/chain";
import { tokenCheckoutApi } from "../src/lib/checkout/api";
import { composePackPayment, issuedPayment, paymentIn, sameInstruction } from "../src/lib/composedPayment";
import { NETWORK, USDC_MINT } from "../src/lib/config";
import { ripPack } from "../src/lib/flow";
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
const dust = getTransferCheckedInstruction({
  source: usdcAccount,
  mint: USDC_MINT,
  destination: usdcAccount,
  authority: player,
  amount: 1n,
  decimals: 6,
});

// Every Pack is bought through a checkout; a destination of null keeps a sold Card's USDC as USDC.
const checkout = await tokenCheckoutApi.open({ wallet: player.address, destination: null });
let kept = false;
const ripped = await ripPack(
  wallet,
  { code: PACK, price: Number(PRICE) },
  (stage) => console.log("stage", stage),
  {
    checkout: { id: checkout.session.id, kind: "public" },
    async compose(issued) {
      const { value } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
      const bytes = composePackPayment({
        issued,
        player: player.address,
        front: [dust],
        computeUnits: 0,
        unitPrice: 1000n,
        lookupTables: {},
        blockhash: value.blockhash,
      });
      const [theirs, ours] = [issuedPayment(issued), paymentIn(bytes)];
      kept =
        ours.ok &&
        ours.signers.length === 1 &&
        ours.feePayer === player.address &&
        sameInstruction(theirs.memo, ours.memo, player.address) &&
        sameInstruction(theirs.transfer, ours.transfer, player.address);
      console.log("composed", bytes.length, "bytes");
      return bytes;
    },
  },
);

report.named("the transaction signed was the composed one, the Player its only signer", kept);
report.named(
  `the server followed the payment under the Player's signature ${signature}`,
  ripped.paymentSignature === signature,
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
