// Draws through the Attestor over HTTP: gets a Quote naming the Card's Custody, asks the Attestor for the transaction,
// signs it as the Player and sends it. A refusal is printed, not thrown.
//   PLAYER_KEY=player.json CARD=<address> PRINCIPAL_USDC=20 [ATTESTOR_URL=http://127.0.0.1:8787] pnpm devnet-attest
import { CARD_MARGIN_PROGRAM_ADDRESS, decodeLoan, findCardMarginPda } from "@card-margin/sdk";
import { fetchEncodedAccount } from "@solana/kit";
import { createCollectorCrypt } from "../src/cc";
import { CC_API, cardFromEnv, rpc, signAndSend, signerFrom } from "./devnet";

const player = await signerFrom(process.env.PLAYER_KEY);
const card = cardFromEnv();
const principal = BigInt(Math.round(Number(process.env.PRINCIPAL_USDC ?? "20") * 1_000_000));
const url = process.env.ATTESTOR_URL ?? "http://127.0.0.1:8787";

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
