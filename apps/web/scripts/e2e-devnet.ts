// End to end on devnet with a fresh wallet and no manual step: rip, Deposit, Draw, then one exit.
//
//   FUNDER_KEY_FILE=<key file with devnet SOL> ATTESTOR_KEY_FILE=<the Config's Attestor key file> \
//     pnpm --filter @kasor/web e2e reclaim|settle|leave|rip-again
//
// reclaim: rip, Deposit, Draw, Reclaim.  settle: rip, Deposit, Draw, the Player's own Settle (give up the Card).
// leave: rip, Deposit, Draw, then stop with the Loan open for the Settle Bot, which sells it at the Deadline.
// rip-again: rip, Deposit, a Draw sized by the Rip again offer, rip the same pack again with it, then Repay.
// CARD_STANDARD=pnft rips 2,500 USDC Pokémon Packs until the Card is a pNFT (MAX_RIPS defaults to 3).
// Add --max to borrow the full amount the sheet offers at the signed price.
// Each run makes its own wallet, funds it with the starter drip, and prints every signature and the checks it made.

import { drawFee } from "@kasor/sdk";
import {
  address,
  createKeyPairFromPrivateKeyBytes,
  getAddressFromPublicKey,
  getTransactionDecoder,
  getTransactionEncoder,
  partiallySignTransaction,
  signature,
} from "@solana/kit";
import { drawLimit } from "../src/lib/borrow";
import { fetchCardInfo } from "../src/lib/cardInfo";
import { readLimits, rpc, usdcBalance } from "../src/lib/chain";
import { NETWORK, PACK_TYPES } from "../src/lib/config";
import { requestCustodyQuote, signAndSendDraw } from "../src/lib/draw";
import { checkDrawTransaction, DRAW_TERMS_VERSION, loadDrawCheckDeps } from "../src/lib/drawCheck";
import { playerSettle, reclaimWithDebt } from "../src/lib/exits";
import { loadMachines, ripPackDirect } from "../src/lib/flow";
import { fetchLoanForCard } from "../src/lib/loans";
import { formatExact, formatOwedCents, formatUsdc } from "../src/lib/money";
import { ripAgainOffer } from "../src/lib/ripAgain";
import { deposit } from "../src/lib/txs";
import type { AppWallet } from "../src/lib/wallet/types";
import { attestDraw, attestorCapabilities } from "../src/server/attestor";
import { DEFAULT_DRIP } from "../src/server/drip";
import { createDripChain } from "../src/server/drip-chain";
import { keyDir, removeKeyFile, saveKeyFile } from "./e2e-keys";
import { pnftPlan, ripInOrder, ripUntilPnft } from "./e2e-pnft";

const mode = process.argv[2];
if (mode !== "reclaim" && mode !== "settle" && mode !== "leave" && mode !== "rip-again") {
  console.error("usage: e2e-devnet.ts reclaim|settle|leave|rip-again");
  process.exit(2);
}
const plan = (() => {
  try {
    return pnftPlan(process.env);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(2);
  }
})();
const funderKeyFile = process.env.FUNDER_KEY_FILE;
if (!funderKeyFile || !process.env.ATTESTOR_KEY_FILE) {
  console.error("FUNDER_KEY_FILE and ATTESTOR_KEY_FILE must name key files");
  process.exit(2);
}
const rpcUrl = process.env.RPC_URL ?? "https://api.devnet.solana.com";
const log = (label: string, value: unknown) => console.log(`${label.padEnd(24)} ${value}`);
const check = (label: string, ok: boolean, detail: string) => {
  log(`${ok ? "PASS" : "FAIL"} ${label}`, detail);
  if (!ok) process.exitCode = 1;
};

if (plan) {
  if (NETWORK !== "devnet") throw new Error("The pNFT run requires devnet");
  // The Draw check and Reclaim ask the same in-process Attestor for its table. Node has no page origin.
  const fetchRemote = globalThis.fetch;
  globalThis.fetch = async (input, init) =>
    input === "/api/attest/capabilities"
      ? Response.json(await attestorCapabilities())
      : fetchRemote(input, init);
}

const seed = crypto.getRandomValues(new Uint8Array(32));
const keyPair = await createKeyPairFromPrivateKeyBytes(seed, true);
const walletAddress = await getAddressFromPublicKey(keyPair.publicKey);
const keyPath = saveKeyFile(
  keyDir(),
  walletAddress,
  seed,
  new Uint8Array(await crypto.subtle.exportKey("raw", keyPair.publicKey)),
);
console.log(
  plan
    ? `wallet key saved to ${keyPath}`
    : `wallet key saved to ${keyPath} (deleted when the run finishes clean)`,
);
const wallet: AppWallet = {
  name: "e2e wallet",
  address: walletAddress,
  async signTransaction(tx) {
    const signed = await partiallySignTransaction([keyPair], getTransactionDecoder().decode(tx));
    return new Uint8Array(getTransactionEncoder().encode(signed));
  },
};
log("mode", mode);
log("fresh wallet", wallet.address);

const drip = plan ? { ...DEFAULT_DRIP, usdc: plan.usdc } : DEFAULT_DRIP;
const funded = await createDripChain({ rpcUrl, funderKey: { kind: "file", path: funderKeyFile } }).send(
  wallet.address,
  drip,
);
log("starter funds", funded);
check(
  "USDC arrived",
  (await usdcBalance(wallet.address)) === drip.usdc * 1_000_000n,
  formatUsdc(await usdcBalance(wallet.address)),
);

let skipped = false;
const rip = (code: string) =>
  ripPackDirect(
    wallet,
    code,
    (stage) => log("rip", stage),
    plan ? (card) => log("pulled mint", card.address) : undefined,
  );
const { reveal, target: depositTarget } = plan
  ? await ripUntilPnft(
      plan.maxRips,
      rip,
      (mint) => fetchCardInfo(address(mint), wallet.address),
      (mint, standard) => {
        skipped = true;
        log(`skipped ${standard} mint`, mint);
      },
    ).catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : error);
      console.error(`key file kept: ${keyPath}`);
      process.exit(1);
    })
  : { reveal: await ripInOrder(PACK_TYPES, rip), target: { standard: "core" as const, ruleSet: null } };
log("pack payment", reveal.paymentSignature);
log("card", `${reveal.card.name} (${reveal.card.address}), Buyback Price ${formatUsdc(reveal.buyback)}`);
const card = address(reveal.card.address);

log("deposit", await deposit(wallet, card, depositTarget));
const loanAfterDeposit = await fetchLoanForCard(card);
check(
  "Loan is Deposited",
  loanAfterDeposit?.state === "deposited",
  `loan number ${loanAfterDeposit?.loanNumber}`,
);

const quote = await requestCustodyQuote(card);
const { limits } = await readLimits();
const { range } = drawLimit(BigInt(quote.price), limits);
if (!range) throw new Error("This Card cannot borrow under the current Config");
const packPrice = BigInt(
  Math.round(((await loadMachines()).find((m) => m.code === reveal.packType)?.price ?? 0) * 1_000_000),
);
const offer =
  mode === "rip-again"
    ? ripAgainOffer({
        buyback: BigInt(quote.price),
        limits,
        pack: { price: packPrice, inStock: true },
        walletUsdc: await usdcBalance(wallet.address),
      })
    : undefined;
if (offer && !offer.ok)
  throw new Error(
    `No Rip again offer: ${JSON.stringify(offer, (_, v) => (typeof v === "bigint" ? String(v) : v))}`,
  );
if (offer?.ok)
  log(
    "rip again offer",
    `pack ${formatUsdc(packPrice)}: borrow ${formatUsdc(offer.borrow)}, from the wallet ${formatUsdc(offer.topUp)}, repay ${formatOwedCents(offer.repay)}`,
  );
const sample = ((BigInt(quote.price) * 3n) / 10n / 1_000_000n) * 1_000_000n;
const target = offer?.ok
  ? offer.borrow
  : process.argv.includes("--max")
    ? range.max
    : sample < range.min
      ? range.min
      : sample;
const principal = target > range.max ? range.max : target;
const shownFee = drawFee(principal, limits.feeBps);
log(
  "terms (base units)",
  JSON.stringify({
    buyback: quote.price,
    maxDrawBps: limits.maxDrawBps,
    feeBps: limits.feeBps,
    principal: String(principal),
    fee: String(shownFee),
    debt: String(principal + shownFee),
  }),
);
const shownDeadline = BigInt(Math.floor(Date.now() / 1000) + 60);
const attested = await attestDraw({
  card,
  player: wallet.address,
  principal: principal.toString(),
  quote,
  termsVersion: DRAW_TERMS_VERSION,
  maxFee: shownFee.toString(),
  minDeadline: shownDeadline.toString(),
});
if (!attested.ok) {
  console.error("Attestor refused:", attested.reason, attested.message);
  process.exit(1);
}
check(
  "the Draw says what was shown",
  (
    await checkDrawTransaction(
      attested.transaction,
      {
        player: wallet.address,
        card,
        termsVersion: DRAW_TERMS_VERSION,
        maxFee: shownFee,
        minDeadline: shownDeadline,
        principal,
        loanNumber: loanAfterDeposit?.loanNumber ?? 0n,
        quote,
        windowEnd: BigInt(Math.floor((reveal.buybackEndsAt ?? new Date(0)).getTime() / 1000)),
      },
      await loadDrawCheckDeps(card, depositTarget.standard),
    )
  ).ok,
  "terms version, fee ceiling, earliest Deadline, principal and Loan number",
);
log(
  "draw size",
  `${Buffer.from(attested.transaction, "base64").length} bytes on the wire (limit 1232), built on the lookup table`,
);
const drawSignature = await signAndSendDraw(
  wallet,
  attested.transaction,
  BigInt(attested.lastValidBlockHeight),
);
log("draw", drawSignature);
const loan = await fetchLoanForCard(card);
check(
  "Loan is Drawn with the amounts asked",
  loan?.state === "drawn" &&
    loan.principal === principal &&
    loan.fee === shownFee &&
    principal + loan.fee <= BigInt(quote.price),
  `principal ${formatUsdc(loan?.principal ?? 0n)}, fee ${formatExact(loan?.fee ?? 0n)}, deadline ${loan?.deadline}`,
);
if (!loan) process.exit(1);

let reclaimSignature: string | undefined;
if (mode === "rip-again") {
  const before = await usdcBalance(wallet.address);
  const second = await ripPackDirect(wallet, reveal.packType, (stage) => log("rip again", stage));
  log("rip again payment", second.paymentSignature);
  log(
    "second card",
    `${second.card.name} (${second.card.address}), Buyback Price ${formatUsdc(second.buyback)}`,
  );
  check(
    "the pack took the borrowed money",
    before - (await usdcBalance(wallet.address)) === packPrice,
    `${formatUsdc(packPrice)} paid`,
  );
  const secondCard = address(second.card.address);
  check(
    "the second Card is the Player's, with no Loan",
    (await fetchCardInfo(secondCard, wallet.address)).owner === wallet.address &&
      (await fetchLoanForCard(secondCard)) === undefined,
    second.card.address,
  );
  const still = await fetchLoanForCard(card);
  check(
    "the first Loan is unchanged",
    still?.state === "drawn" && still.principal === principal && still.fee === shownFee,
    `owes ${formatUsdc(principal + shownFee)}`,
  );
  reclaimSignature = await reclaimWithDebt(wallet, loan);
  log("repay", reclaimSignature);
  check(
    "first Card is back",
    (await fetchCardInfo(card, wallet.address)).owner === wallet.address,
    "owner is the fresh wallet",
  );
  check("Loan closed", (await fetchLoanForCard(card)) === undefined, "no Loan account");
} else if (mode === "reclaim") {
  reclaimSignature = await reclaimWithDebt(wallet, loan);
  log("reclaim", reclaimSignature);
  check(
    "Card is back",
    (await fetchCardInfo(card, wallet.address)).owner === wallet.address,
    "owner is the fresh wallet",
  );
  check("Loan closed", (await fetchLoanForCard(card)) === undefined, "no Loan account");
} else if (mode === "settle") {
  const before = await usdcBalance(wallet.address);
  const { signature, price } = await playerSettle(wallet, loan);
  log("settle (give up)", signature);
  const received = (await usdcBalance(wallet.address)) - before;
  check(
    "Player paid the share",
    received === price - loan.principal - loan.fee,
    `${formatUsdc(received)} of a ${formatUsdc(price)} sale`,
  );
  check("Loan closed", (await fetchLoanForCard(card)) === undefined, "no Loan account");
} else {
  log(
    "left open",
    `Loan ${loan.address} for the Settle Bot; deadline ${new Date(Number(loan.deadline) * 1000).toISOString()}`,
  );
  log(
    "watch for it",
    `Loan account ${loan.address} should disappear after the deadline; the player's Claim then holds the share`,
  );
}
async function reportTransaction(label: string, id: string) {
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, 1000));
    const tx = await rpc
      .getTransaction(signature(id), {
        encoding: "base64",
        commitment: "confirmed",
        maxSupportedTransactionVersion: 0,
      })
      .send()
      .catch(() => null);
    if (tx?.meta?.computeUnitsConsumed != null) {
      const bytes = Buffer.from(tx.transaction[0], "base64").length;
      check(label, true, `${id}, ${bytes} bytes on the wire, ${tx.meta.computeUnitsConsumed} compute units`);
      return;
    }
  }
  check(label, false, `Transaction details unavailable for ${id}`);
}

if (plan) {
  await reportTransaction("Draw", drawSignature);
  if (reclaimSignature) await reportTransaction("Reclaim", reclaimSignature);
}
const keep = skipped || Boolean(process.exitCode) || mode === "leave";
console.log(`key file ${removeKeyFile(keyPath, { keep })}${keep ? `: ${keyPath}` : ""}`);
console.log(process.exitCode ? "FAILED" : "DONE");
process.exit(process.exitCode ?? 0);
