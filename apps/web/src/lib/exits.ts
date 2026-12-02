import type { CollectorCryptSettleQuote } from "@card-margin/sdk";
import { PNFT_SETTLE_MEMO_MAX_LEN, policyRentDestination } from "@card-margin/sdk";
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
import { loadPnftLookupTable, loadSettleLookupTable } from "./lookupTable";
import { buildForRuleSet } from "./ruleSet";
import { POLICY_UNREADABLE, reclaimInstructions, settleInstructions } from "./standardTx";
import { exitTransaction, unsignedTransaction } from "./txs";
import type { AppWallet } from "./wallet/types";

/** What a Player reads when Collector Crypt's price offer for the Card carries a note the sale cannot use. */
export const MEMO_TOO_LONG =
  "Collector Crypt's price offer for this Card cannot be used, so it cannot be given up right now. Nothing was signed. Try again later.";

/** Collector Crypt's policy account on devnet and mainnet. */
const POLICY = address("6UjEiB4XzrFmxxfzchy95Vygaeo11uvstBYJTqDTbHjq");

/**
 * The exit's transaction, unsigned. For a pNFT the rule set it passes is the one the Metadata names right now, found the way
 * the Bot finds it; a Core Card and a legacy NFT pass none.
 */
const exitBytes = (
  loan: OpenLoan,
  build: (ruleSet: Address | null) => Promise<Uint8Array>,
): Promise<Uint8Array> => (loan.standard === "pnft" ? buildForRuleSet(loan.card, build) : build(null));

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
