// End to end on devnet with a fresh wallet and no manual step: rip, Deposit, Draw, then one exit.
//
//   FUNDER_KEY_FILE=<key file with devnet SOL> ATTESTOR_KEY_FILE=<the Config's Attestor key file> \
//     pnpm --filter @kasor/web e2e reclaim|settle|leave
//
// reclaim: rip, Deposit, Draw, Reclaim.  settle: rip, Deposit, Draw, the Player's own Settle (give up the Card).
// leave: rip, Deposit, Draw, then stop with the Loan open for the Settle Bot, which sells it at the Deadline.
// Add --max to borrow the full amount the sheet offers at the signed price.
// Each run makes its own wallet, funds it with the starter drip, and prints every signature and the checks it made.
import { drawFee } from "@kasor/sdk";
import { checkDrawTransaction, DRAW_TERMS_VERSION, loadDrawCheckDeps } from "../src/lib/drawCheck";
import {
  address,
  createKeyPairFromPrivateKeyBytes,
  getAddressFromPublicKey,
  getTransactionDecoder,
  getTransactionEncoder,
  partiallySignTransaction,
} from "@solana/kit";
import { drawLimit } from "../src/lib/borrow";
import { readLimits, usdcBalance } from "../src/lib/chain";
import { PACK_TYPES } from "../src/lib/config";
import { homedir } from "node:os";
import { join } from "node:path";
import { removeKeyFile, saveKeyFile } from "./e2e-keys";
import { requestCustodyQuote, signAndSendDraw } from "../src/lib/draw";
import { reclaimWithDebt, playerSettle } from "../src/lib/exits";
import { CcError } from "../src/lib/cc";
import { ripPackDirect } from "../src/lib/flow";
import { fetchLoanForCard } from "../src/lib/loans";
import { formatExact, formatUsdc } from "../src/lib/money";
import { deposit } from "../src/lib/txs";
import { fetchCardInfo } from "../src/lib/useYours";
import type { AppWallet } from "../src/lib/wallet/types";
import { createDripChain } from "../src/server/drip-chain";
import { DEFAULT_DRIP } from "../src/server/drip";
import { attestDraw } from "../src/server/attestor";

const mode = process.argv[2];
if (mode !== "reclaim" && mode !== "settle" && mode !== "leave") {
  console.error("usage: e2e-devnet.ts reclaim|settle|leave");
  process.exit(2);
}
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

// A fresh wallet that signs with its own key, as the browser's demo wallet does.
const seed = crypto.getRandomValues(new Uint8Array(32));
const keyPair = await createKeyPairFromPrivateKeyBytes(seed, true);
const walletAddress = await getAddressFromPublicKey(keyPair.publicKey);
// The key goes to disk before the wallet is funded: if this run dies halfway, what it left can be cleaned up with it.
const keyDir = process.env.E2E_KEY_DIR ?? join(homedir(), ".local/state/kasor/e2e-keys");
const keyPath = saveKeyFile(keyDir, walletAddress, seed, new Uint8Array(await crypto.subtle.exportKey("raw", keyPair.publicKey)));
console.log(`wallet key saved to ${keyPath} (deleted when the run finishes clean)`);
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

const funded = await createDripChain({ rpcUrl, funderKeyFile }).send(wallet.address, DEFAULT_DRIP);
log("starter funds", funded);
check("USDC arrived", (await usdcBalance(wallet.address)) === DEFAULT_DRIP.usdc * 1_000_000n, formatUsdc(await usdcBalance(wallet.address)));

// The first of the known pack types whose machine is not empty; the app itself rips only the machine the Player chose.
const reveal = await (async () => {
  for (const code of PACK_TYPES) {
    try {
      return await ripPackDirect(wallet, code, (stage) => log("rip", stage));
    } catch (e) {
      if (!(e instanceof CcError && e.machineEmpty)) throw e;
    }
  }
  throw new Error("Every known pack machine is empty");
})();
log("pack payment", reveal.paymentSignature);
log("card", `${reveal.card.name} (${reveal.card.address}), Buyback Price ${formatUsdc(reveal.buyback)}`);
const card = address(reveal.card.address);

log("deposit", await deposit(wallet, card, { standard: "core", ruleSet: null }));
const loanAfterDeposit = await fetchLoanForCard(card);
check("Loan is Deposited", loanAfterDeposit?.state === "deposited", `loan number ${loanAfterDeposit?.loanNumber}`);

const quote = await requestCustodyQuote(card);
const { limits } = await readLimits();
const { range } = drawLimit(BigInt(quote.price), limits);
if (!range) throw new Error("This Card cannot borrow under the current Config");
const sample = BigInt(quote.price) * 3n / 10n / 1_000_000n * 1_000_000n;
const target = process.argv.includes("--max") ? range.max : sample < range.min ? range.min : sample;
const principal = target > range.max ? range.max : target;
const shownFee = drawFee(principal, limits.feeBps);
log("terms (base units)", JSON.stringify({
  buyback: quote.price,
  maxDrawBps: limits.maxDrawBps,
  feeBps: limits.feeBps,
  principal: String(principal),
  fee: String(shownFee),
  debt: String(principal + shownFee),
}));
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
  (await checkDrawTransaction(attested.transaction, {
    player: wallet.address,
    card,
    termsVersion: DRAW_TERMS_VERSION,
    maxFee: shownFee,
    minDeadline: shownDeadline,
    principal,
    loanNumber: loanAfterDeposit?.loanNumber ?? 0n,
    quote,
    windowEnd: BigInt(Math.floor((reveal.buybackEndsAt ?? new Date(0)).getTime() / 1000)),
  }, await loadDrawCheckDeps(card))).ok,
  "terms version, fee ceiling, earliest Deadline, principal and Loan number",
);
log("draw size", `${Buffer.from(attested.transaction, "base64").length} bytes on the wire (limit 1232), built on the lookup table`);
const drawSignature = await signAndSendDraw(wallet, attested.transaction, BigInt(attested.lastValidBlockHeight));
log("draw", drawSignature);
const loan = await fetchLoanForCard(card);
check(
  "Loan is Drawn with the amounts asked",
  loan?.state === "drawn" && loan.principal === principal && loan.fee === shownFee && principal + loan.fee <= BigInt(quote.price),
  `principal ${formatUsdc(loan?.principal ?? 0n)}, fee ${formatExact(loan?.fee ?? 0n)}, deadline ${loan?.deadline}`,
);
if (!loan) process.exit(1);

if (mode === "reclaim") {
  log("reclaim", await reclaimWithDebt(wallet, loan));
  check("Card is back", (await fetchCardInfo(card, wallet.address)).owner === wallet.address, "owner is the fresh wallet");
  check("Loan closed", (await fetchLoanForCard(card)) === undefined, "no Loan account");
} else if (mode === "settle") {
  const before = await usdcBalance(wallet.address);
  const { signature, price } = await playerSettle(wallet, loan);
  log("settle (give up)", signature);
  const received = (await usdcBalance(wallet.address)) - before;
  check("Player paid the share", received === price - loan.principal - loan.fee, `${formatUsdc(received)} of a ${formatUsdc(price)} sale`);
  check("Loan closed", (await fetchLoanForCard(card)) === undefined, "no Loan account");
} else {
  log("left open", `Loan ${loan.address} for the Settle Bot; deadline ${new Date(Number(loan.deadline) * 1000).toISOString()}`);
  log("watch for it", `Loan account ${loan.address} should disappear after the deadline; the player's Claim then holds the share`);
}
const keep = Boolean(process.exitCode) || mode === "leave";
console.log(`key file ${removeKeyFile(keyPath, { keep })}${keep ? `: ${keyPath}` : ""}`);
console.log(process.exitCode ? "FAILED" : "DONE");
