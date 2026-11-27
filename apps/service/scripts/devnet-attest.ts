// Draws through the Attestor over HTTP: gets a Quote naming the Card's Custody, asks the Attestor for the transaction,
// signs it as the Player and sends it. A refusal is printed, not thrown. DRY_RUN=1 asks and prints, and signs nothing.
//   PLAYER_KEY=player.json CARD=<address> PRINCIPAL_USDC=20 [ATTESTOR_URL=http://127.0.0.1:8787] [DRY_RUN=1] \
//     [MIN_DEADLINE=<unix seconds>] pnpm devnet-attest
// ATTESTOR_URL is the base the path `/attest` is added to: the service's own server, or `http://localhost:3111/api` for
// the web app's route. The request carries the terms the Player accepts, as the browser sends them: this build's terms
// version, the fee the Config implies as the most accepted, and MIN_DEADLINE as the earliest Deadline accepted (default:
// a minute from now, which accepts any Deadline the program can set).
import { CARD_MARGIN_PROGRAM_ADDRESS, decodeLoan, findCardMarginPda, TERMS_VERSION } from "@card-margin/sdk";
import { fetchEncodedAccount } from "@solana/kit";
import { createCollectorCrypt } from "../src/cc";
import { createChain } from "../src/chain";
import { CC_API, cardFromEnv, RPC, rpc, signAndSend, signerFrom } from "./devnet";

const player = await signerFrom(process.env.PLAYER_KEY);
const card = cardFromEnv();
const principal = BigInt(Math.round(Number(process.env.PRINCIPAL_USDC ?? "20") * 1_000_000));
const url = process.env.ATTESTOR_URL ?? "http://127.0.0.1:8787";
const dryRun = process.env.DRY_RUN === "1";
const { limits } = await createChain({ rpcUrl: RPC }).getConfig();
const maxFee = (principal * BigInt(limits.feeBps) + 9_999n) / 10_000n;
const minDeadline = BigInt(process.env.MIN_DEADLINE ?? Math.floor(Date.now() / 1000) + 60);

const [custody] = await findCardMarginPda("custody", card);
const [loanAddress] = await findCardMarginPda("loan", card);
const cc = createCollectorCrypt({ baseUrl: CC_API });
const outcome = await cc.requestQuote({ card, custody, sellerProgram: CARD_MARGIN_PROGRAM_ADDRESS });
if (outcome.kind !== "quote") throw new Error(`no Quote: ${outcome.cause} ${outcome.detail}`);
console.log(
  `Quote ${outcome.quote.quoteId}: price ${outcome.quote.price}, expires ${outcome.quote.expiresAt}`,
);

const response = await fetch(`${url}/attest`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    card,
    player: player.address,
    principal: principal.toString(),
    quote: outcome.quote,
    termsVersion: TERMS_VERSION,
    maxFee: maxFee.toString(),
    minDeadline: minDeadline.toString(),
  }),
});
const body = await response.json();
console.log(
  `Attestor answered HTTP ${response.status}:`,
  JSON.stringify({
    ...body,
    transaction: body.transaction ? `<${body.transaction.length} base64 characters>` : undefined,
  }),
);
if (!response.ok) process.exit(response.status === 422 ? 0 : 1);
if (dryRun) {
  console.log(
    `DRY_RUN: not signed or sent (terms version ${TERMS_VERSION}, max fee ${maxFee}, min Deadline ${minDeadline})`,
  );
  process.exit(0);
}

const signature = await signAndSend(body.transaction, player);
console.log(`Draw: ${signature}`);
const account = await fetchEncodedAccount(rpc, loanAddress, { commitment: "confirmed" });
if (!account.exists) throw new Error("the Loan account is gone");
const loan = decodeLoan(account).data;
console.log(
  "Loan",
  JSON.stringify(
    {
      state: ["Deposited", "Drawn"][loan.state],
      principal: loan.principal,
      fee: loan.fee,
      floor: loan.floor,
      windowEnd: loan.windowEnd,
      deadline: loan.deadline,
      drawnAt: loan.drawnAt,
      deadlineMinusDrawnAt: loan.deadline - loan.drawnAt,
    },
    (_, v) => (typeof v === "bigint" ? v.toString() : v),
  ),
);
