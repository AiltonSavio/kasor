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
import { pnftExitBytes } from "./ruleSet";
import { POLICY_UNREADABLE, reclaimInstructions, settleInstructions } from "./standardTx";
import { mergeComputeBudget } from "./swapRepay";
import { type SwapQuote, SwapRefused, swapInstructions } from "./tokenSwap";
import { exitTransaction, unsignedTransaction } from "./txs";
import type { AppWallet } from "./wallet/types";

/** What a Player reads when Collector Crypt's price offer for the Card carries a note the sale cannot use. */
export const MEMO_TOO_LONG =
  "Collector Crypt's price offer for this Card cannot be used, so it cannot be given up right now. Nothing was signed. Try again later.";

/** Collector Crypt's policy account on devnet and mainnet. */
const POLICY = address("6UjEiB4XzrFmxxfzchy95Vygaeo11uvstBYJTqDTbHjq");

/**
 * The exit's transaction, unsigned. For a pNFT the rule set it passes is the one the Metadata names right now, found by the
 * SDK's `chooseRuleSet` as for the Bot; a Core Card and a legacy NFT pass none.
 */
const exitBytes = (
  loan: OpenLoan,
  build: (ruleSet: Address | null) => Promise<Uint8Array>,
): Promise<Uint8Array> => (loan.standard === "pnft" ? pnftExitBytes(loan.card, build) : build(null));

/** Reclaim: the Player's USDC pays principal plus fee into the Pool and the exact Card comes back. */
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

/**
 * Repay with a token the Player holds (ticket 113): Jupiter's swap into USDC, then the Repay, as one unsigned transaction on the
 * swap's lookup tables and ours for the Card's kind. Throws TransactionTooLarge when it does not fit, before any wallet is asked.
 */
export async function swapRepayBytes(loan: OpenLoan, player: Address, quote: SwapQuote): Promise<Uint8Array> {
  const swap = await swapInstructions(quote, player);
  // A pNFT or legacy Repay needs our pNFT table to fit (ticket 110), and an unreadable one says so. Our Core table only helps it
  // fit (Kasor's is on devnet only): where it cannot be read, the size check decides.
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

/** One approval: the swap and the Repay land together or not at all. */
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

/** Where Collector Crypt's policy says the closed token account's rent goes, read as the policy stands now. */
export async function currentRentDestination(): Promise<Address> {
  const { value } = await rpc.getAccountInfo(POLICY, { commitment: "confirmed", encoding: "base64" }).send();
  if (!value) throw new Error(POLICY_UNREADABLE);
  try {
    return policyRentDestination(fromBase64(value.data[0]));
  } catch {
    throw new Error(POLICY_UNREADABLE);
  }
}

/**
 * Give up the Card: the Player's own Settle. It sells at the Quote it is given, the one whose price the Player was shown
 * (a fresh one naming the Custody is fetched when none is given), the Player's USDC account is created if missing, and the
 * Player's share is paid straight to it. The Player is the caller and, for a pNFT or legacy NFT, the payer. Returns the signature and the
 * Quote's price.
 */
export async function playerSettle(
  wallet: AppWallet,
  loan: OpenLoan,
  shown?: CustodyQuote,
): Promise<{ signature: string; price: bigint }> {
  const quote = (shown ?? (await requestCustodyQuote(loan.card))) as unknown as CollectorCryptSettleQuote;
  // A pNFT or legacy Settle accepts a note of at most 100 bytes on the price offer; the SDK refuses a longer one before anything is
  // signed, and this says so in words a Player can read, before any account is read or created.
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
