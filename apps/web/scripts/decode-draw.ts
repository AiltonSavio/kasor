// Read-only: for a Card, finds the transaction that drew its Loan, decodes the `draw` instruction from the chain and reads
// the Loan account, so what the ticket showed can be compared with what landed.
//   pnpm exec tsx scripts/decode-draw.ts <card address> [out.json]
import { writeFileSync } from "node:fs";
import {
  CARD_MARGIN_PROGRAM_ADDRESS,
  DRAW_DISCRIMINATOR,
  findLoanPda,
  getDrawInstructionDataDecoder,
  getLoanDecoder,
} from "@card-margin/sdk";
import { address, getBase64Encoder, getCompiledTransactionMessageDecoder, getTransactionDecoder, type Signature } from "@solana/kit";
import { rpc } from "../src/lib/chain";

const card = address(process.argv[2] ?? "");
const [loanAddress] = await findLoanPda({ card });
const account = await rpc.getAccountInfo(loanAddress, { encoding: "base64", commitment: "confirmed" }).send();
const loan = account.value ? getLoanDecoder().decode(new Uint8Array(getBase64Encoder().encode(account.value.data[0]))) : undefined;

const history = await rpc.getSignaturesForAddress(loanAddress, { limit: 20, commitment: "confirmed" }).send();
let found: Record<string, unknown> | undefined;
for (const entry of history) {
  if (entry.err) continue;
  const tx = await rpc.getTransaction(entry.signature as Signature, { maxSupportedTransactionVersion: 0, encoding: "base64", commitment: "confirmed" }).send();
  if (!tx) continue;
  const raw = new Uint8Array(getBase64Encoder().encode(tx.transaction[0] as string));
  const message = getCompiledTransactionMessageDecoder().decode(getTransactionDecoder().decode(raw).messageBytes);
  if (message.version !== 0) continue;
  for (const ix of message.instructions) {
    if (message.staticAccounts[ix.programAddressIndex] !== CARD_MARGIN_PROGRAM_ADDRESS) continue;
    const data = ix.data ?? new Uint8Array();
    if (!DRAW_DISCRIMINATOR.every((b, i) => data[i] === b)) continue;
    const d = getDrawInstructionDataDecoder().decode(data);
    found = {
      signature: entry.signature,
      slot: String(entry.slot),
      blockTime: tx.blockTime ? String(tx.blockTime) : null,
      instructions: message.instructions.length,
      signers: message.header.numSignerAccounts,
      draw: {
        termsVersion: d.termsVersion,
        maxFee: String(d.maxFee),
        minDeadline: String(d.minDeadline),
        principal: String(d.principal),
        expectedLoanNumber: String(d.expectedLoanNumber),
        windowEnd: String(d.windowEnd),
        ed25519IxIndex: d.ed25519IxIndex,
        quote: { price: String(d.quote.price), expiresAt: String(d.quote.expiresAt), quoteId: String(d.quote.quoteId) },
      },
    };
  }
  if (found) break;
}
const out = {
  card,
  loanAddress,
  loan: loan
    ? {
        version: loan.version,
        state: loan.state === 1 ? "Drawn" : "Deposited",
        loanNumber: String(loan.loanNumber),
        principal: String(loan.principal),
        fee: String(loan.fee),
        floor: String(loan.floor),
        windowEnd: String(loan.windowEnd),
        deadline: String(loan.deadline),
        drawnAt: String(loan.drawnAt),
        player: loan.player,
      }
    : null,
  drawTransaction: found ?? null,
};
const text = JSON.stringify(out, null, 2);
console.log(text);
if (process.argv[3]) writeFileSync(process.argv[3], text);
