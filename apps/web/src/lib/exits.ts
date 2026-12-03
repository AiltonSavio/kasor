import type { CollectorCryptSettleQuote } from "@kasor/sdk";
import { PNFT_SETTLE_MEMO_MAX_LEN, policyRentDestination } from "@kasor/sdk";
import { type Address, address, createNoopSigner } from "@solana/kit";
import {
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstructionAsync,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import type { CustodyQuote } from "./cc";
import { fromBase64, rpc, sendAndConfirm } from "./chain";
import { USDC_MINT } from "./config";
import { requestCustodyQuote } from "./draw";
import type { OpenLoan } from "./loans";
import {
  loadLookupTables,
  loadPnftLookupTable,
  loadSettleLookupTable,
  TABLE_UNREADABLE,
} from "./lookupTable";
import { buildForRuleSet } from "./ruleSet";
import { POLICY_UNREADABLE, reclaimInstructions, settleInstructions } from "./standardTx";
import { mergeComputeBudget } from "./swapRepay";
import { type SwapQuote, SwapRefused, swapInstructions } from "./tokenSwap";
import { exitTransaction, unsignedTransaction } from "./txs";
import type { AppWallet } from "./wallet/types";

export const MEMO_TOO_LONG =
  "Collector Crypt's price offer for this Card cannot be used, so it cannot be given up right now. Nothing was signed. Try again later.";

const POLICY = address("6UjEiB4XzrFmxxfzchy95Vygaeo11uvstBYJTqDTbHjq");

const exitBytes = (
  loan: OpenLoan,
  build: (ruleSet: Address | null) => Promise<Uint8Array>,
): Promise<Uint8Array> => (loan.standard === "pnft" ? buildForRuleSet(loan.card, build) : build(null));

export async function reclaimWithDebt(wallet: AppWallet, loan: OpenLoan): Promise<string> {
  const bytes = await exitBytes(loan, async (ruleSet) =>
    exitTransaction(
      loan,
      wallet.address,
      await reclaimInstructions({ loan, player: address(wallet.address), ruleSet }),
    ),
  );
  return sendAndConfirm(await wallet.signTransaction(bytes));
}

export async function swapRepayBytes(loan: OpenLoan, player: Address, quote: SwapQuote): Promise<Uint8Array> {
  const swap = await swapInstructions(quote, player);
  const tokenMetadata = loan.standard === "pnft" || loan.standard === "legacy";
  const [theirs, ours] = await Promise.all([
    loadLookupTables(swap.tables),
    tokenMetadata ? loadPnftLookupTable() : loadSettleLookupTable().catch(() => ({})),
  ]).catch((error: unknown) => {
    throw new SwapRefused(error instanceof Error ? error.message : TABLE_UNREADABLE);
  });
  return exitBytes(loan, async (ruleSet) =>
    unsignedTransaction(
      player,
      mergeComputeBudget(swap, await reclaimInstructions({ loan, player, ruleSet })),
      { ...theirs, ...ours },
    ),
  );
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

export async function currentRentDestination(): Promise<Address> {
  const { value } = await rpc.getAccountInfo(POLICY, { commitment: "confirmed", encoding: "base64" }).send();
  if (!value) throw new Error(POLICY_UNREADABLE);
  try {
    return policyRentDestination(fromBase64(value.data[0]));
  } catch {
    throw new Error(POLICY_UNREADABLE);
  }
}

export async function playerSettle(
  wallet: AppWallet,
  loan: OpenLoan,
  shown?: CustodyQuote,
): Promise<{ signature: string; price: bigint }> {
  const quote = (shown ?? (await requestCustodyQuote(loan.card))) as unknown as CollectorCryptSettleQuote;
  const tokenMetadata = loan.standard === "pnft" || loan.standard === "legacy";
  if (tokenMetadata && new TextEncoder().encode(quote.memo).length > PNFT_SETTLE_MEMO_MAX_LEN) {
    throw new Error(MEMO_TOO_LONG);
  }
  const player = createNoopSigner(wallet.address);
  const [destination] = await findAssociatedTokenPda({
    owner: wallet.address,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint: USDC_MINT,
  });
  const createAccount = await getCreateAssociatedTokenIdempotentInstructionAsync({
    payer: player,
    owner: wallet.address,
    mint: USDC_MINT,
  });
  const rentDestination = tokenMetadata ? await currentRentDestination() : undefined;
  const tables = tokenMetadata ? await loadPnftLookupTable() : await loadSettleLookupTable();
  const bytes = await exitBytes(loan, async (ruleSet) =>
    unsignedTransaction(
      wallet.address,
      [
        createAccount,
        ...(await settleInstructions({
          loan,
          player: address(wallet.address),
          ruleSet,
          policy: POLICY,
          rentDestination,
          playerDestination: destination as Address,
          quote,
        })),
      ],
      tables,
    ),
  );
  const signature = await sendAndConfirm(await wallet.signTransaction(bytes));
  return { signature, price: BigInt(quote.price) };
}
