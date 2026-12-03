import type { CollectorCryptSettleQuote, Exit } from "@kasor/sdk";
import { type Address, address } from "@solana/kit";
import type { CustodyQuote } from "./cc";
import { sendAndConfirm } from "./chain";
import { requestCustodyQuote } from "./draw";
import { buildPlayerExit, exitToSign, LOAN_CHANGED, tableErrorOf } from "./exitChain";
import { fetchLoanForCard, type OpenLoan } from "./loans";
import { loadLookupTables, TABLE_UNREADABLE } from "./lookupTable";
import { type SwapQuote, SwapRefused, swapInstructions } from "./tokenSwap";
import { TransactionTooLarge } from "./txs";
import type { AppWallet } from "./wallet/types";

const exitOf = (loan: Pick<OpenLoan, "card" | "loanNumber">, by: Address) => ({
  card: loan.card,
  loanNumber: loan.loanNumber,
  by,
});

async function signAndSend(wallet: AppWallet, exit: Exit): Promise<string> {
  const bytes = exitToSign(await buildPlayerExit(exit));
  return sendAndConfirm(await wallet.signTransaction(bytes));
}

export async function reclaimWithDebt(wallet: AppWallet, loan: OpenLoan): Promise<string> {
  return signAndSend(wallet, { kind: "reclaim", ...exitOf(loan, address(wallet.address)) });
}

/** Takes back a Card that was only deposited. A Loan drawn since the screen read it is refused: this never pays. */
export async function reclaimUndrawn(wallet: AppWallet, card: Address): Promise<string> {
  const loan = await fetchLoanForCard(card);
  if (!loan) throw new Error("This Card has no Loan to take back.");
  const built = await buildPlayerExit({ kind: "reclaim", ...exitOf(loan, address(wallet.address)) });
  if (built.ok && built.notes.repays && loan.state !== "drawn") throw new Error(LOAN_CHANGED);
  return sendAndConfirm(await wallet.signTransaction(exitToSign(built)));
}

export async function swapRepayBytes(loan: OpenLoan, player: Address, quote: SwapQuote): Promise<Uint8Array> {
  const swap = await swapInstructions(quote, player);
  const lookupTables = await loadLookupTables(swap.tables).catch((error: unknown) => {
    throw new SwapRefused(error instanceof Error ? error.message : TABLE_UNREADABLE);
  });
  const built = await buildPlayerExit({
    kind: "reclaim",
    ...exitOf(loan, player),
    first: {
      instructions: swap.instructions,
      computeUnits: swap.computeUnits,
      unitPrice: swap.unitPrice,
      lookupTables,
    },
  });
  if (!built.ok && built.reason === "does-not-fit")
    throw new TransactionTooLarge(built.standard === "core" ? undefined : tableErrorOf(built));
  return exitToSign(built);
}

export async function repayWithSwap(
  wallet: AppWallet,
  loan: OpenLoan,
  quote: SwapQuote,
  deps: {
    build: typeof swapRepayBytes;
    send: (signed: Uint8Array) => Promise<string>;
  } = { build: swapRepayBytes, send: sendAndConfirm },
): Promise<string> {
  return deps.send(await wallet.signTransaction(await deps.build(loan, wallet.address, quote)));
}

export async function playerSettle(
  wallet: AppWallet,
  loan: OpenLoan,
  shown?: CustodyQuote,
): Promise<{ signature: string; price: bigint }> {
  const quote = (shown ?? (await requestCustodyQuote(loan.card))) as unknown as CollectorCryptSettleQuote;
  const signature = await signAndSend(wallet, {
    kind: "settle",
    quote,
    ...exitOf(loan, address(wallet.address)),
  });
  return { signature, price: BigInt(quote.price) };
}
