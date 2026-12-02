import {
  type CollectorCryptSettleQuote,
  getDepositCardInstructionAsync,
  getDepositLegacyInstructions,
  getDepositPnftInstructions,
  getReclaimLegacyInstructions,
  getReclaimPnftInstructions,
  getReclaimUndrawnInstruction,
  getReclaimWithDebtInstruction,
  getSettleInstructions,
  getSettleLegacyInstructions,
  getSettlePnftInstructions,
} from "@card-margin/sdk";
import { type Address, createNoopSigner, type Instruction } from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { COLLECTION, USDC_MINT } from "./config";
import type { CardStandard, OpenLoan } from "./loans";

/** What the app cannot do with a Card of a standard it does not handle. */
/** What a Player reads when the price policy that decides where a closed account's rent goes cannot be read. */
export const POLICY_UNREADABLE =
  "We could not read what we need from Collector Crypt to give up this Card. Try again in a moment.";

const UNSUPPORTED = "This Card cannot be borrowed against. You can still sell it back.";

/**
 * The Deposit for a Card, by its standard. The Player signs every kind and pays for a pNFT's or legacy NFT's transfer: nobody
 * else is involved in their own Deposit. `ruleSet` is the rule set the pNFT's Metadata names right now (null for none); a legacy
 * NFT has none.
 */
export async function depositInstructions(input: {
  standard: CardStandard | "unsupported";
  player: Address;
  card: Address;
  ruleSet: Address | null;
}): Promise<Instruction[]> {
  const player = createNoopSigner(input.player);
  if (input.standard === "core") {
    return [await getDepositCardInstructionAsync({ player, card: input.card, collection: COLLECTION })];
  }
  if (input.standard === "pnft") {
    return getDepositPnftInstructions({ player, card: input.card, ruleSet: input.ruleSet });
  }
  if (input.standard === "legacy") {
    return getDepositLegacyInstructions({ player, card: input.card });
  }
  throw new Error(UNSUPPORTED);
}

/**
 * Repay a drawn Loan (the Player's USDC pays principal plus fee and the Card comes back), or take back a Card that was
 * only deposited (nothing owed, no Config). A pNFT's or legacy NFT's Reclaim names the Player as the payer of its transfer:
 * they pay for their own token account (and a pNFT's token record) and receive the Custody's emptied accounts.
 */
export async function reclaimInstructions(input: {
  loan: OpenLoan;
  player: Address;
  ruleSet: Address | null;
}): Promise<Instruction[]> {
  const { loan } = input;
  const player = createNoopSigner(input.player);
  if (loan.standard === "core") {
    return [
      loan.state === "drawn"
        ? await getReclaimWithDebtInstruction({
            player,
            card: loan.card,
            collection: COLLECTION,
            usdcMint: USDC_MINT,
            expectedLoanNumber: loan.loanNumber,
          })
        : await getReclaimUndrawnInstruction({
            player,
            card: loan.card,
            collection: COLLECTION,
            expectedLoanNumber: loan.loanNumber,
          }),
    ];
  }
  if (loan.standard === "pnft") {
    const [playerUsdc] = await findAssociatedTokenPda({
      owner: input.player,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
      mint: USDC_MINT,
    });
    return getReclaimPnftInstructions({
      player,
      payer: player,
      card: loan.card,
      ruleSet: input.ruleSet,
      expectedLoanNumber: loan.loanNumber,
      repay: loan.state === "drawn" ? { usdcMint: USDC_MINT, playerUsdc } : undefined,
    });
  }
  if (loan.standard === "legacy") {
    const [playerUsdc] = await findAssociatedTokenPda({
      owner: input.player,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
      mint: USDC_MINT,
    });
    return getReclaimLegacyInstructions({
      player,
      payer: player,
      card: loan.card,
      expectedLoanNumber: loan.loanNumber,
      repay: loan.state === "drawn" ? { usdcMint: USDC_MINT, playerUsdc } : undefined,
    });
  }
  throw new Error("This Card's Loan cannot be handled by this version of the app.");
}

/**
 * The Player's own Settle (Give up the Card), by the Loan's standard. For a pNFT the Player is the caller and the payer, and
 * `rentDestination` is read from Collector Crypt's policy as it stands now.
 */
export async function settleInstructions(input: {
  loan: OpenLoan;
  player: Address;
  ruleSet: Address | null;
  policy: Address;
  /** Required for a pNFT or legacy NFT: where Collector Crypt's policy sends the closed token account's rent. */
  rentDestination?: Address;
  playerDestination: Address;
  quote: CollectorCryptSettleQuote;
}): Promise<Instruction[]> {
  const { loan } = input;
  const caller = createNoopSigner(input.player);
  if (loan.standard === "core") {
    return getSettleInstructions({
      caller,
      player: input.player,
      card: loan.card,
      collection: COLLECTION,
      ccPolicy: input.policy,
      usdcMint: USDC_MINT,
      expectedLoanNumber: loan.loanNumber,
      playerDestination: input.playerDestination,
      quote: input.quote,
    });
  }
  if (loan.standard === "pnft") {
    if (!input.rentDestination) throw new Error(POLICY_UNREADABLE);
    return getSettlePnftInstructions({
      caller,
      payer: caller,
      player: input.player,
      card: loan.card,
      ruleSet: input.ruleSet,
      ccPolicy: input.policy,
      rentDestination: input.rentDestination,
      usdcMint: USDC_MINT,
      expectedLoanNumber: loan.loanNumber,
      playerDestination: input.playerDestination,
      quote: input.quote,
    });
  }
  if (loan.standard === "legacy") {
    if (!input.rentDestination) throw new Error(POLICY_UNREADABLE);
    return getSettleLegacyInstructions({
      caller,
      payer: caller,
      player: input.player,
      card: loan.card,
      ccPolicy: input.policy,
      rentDestination: input.rentDestination,
      usdcMint: USDC_MINT,
      expectedLoanNumber: loan.loanNumber,
      playerDestination: input.playerDestination,
      quote: input.quote,
    });
  }
  throw new Error("This Card's Loan cannot be handled by this version of the app.");
}
