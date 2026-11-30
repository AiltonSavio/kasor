import { getPmClaimWinningsInstruction, type PmMarket } from "@card-margin/sdk";
import { type Address, address, type Instruction } from "@solana/kit";
import { sendAndConfirm } from "../chain";
import type { OpenLoan } from "../loans";
import { loadPnftLookupTable } from "../lookupTable";
import { buildForRuleSet } from "../ruleSet";
import { reclaimInstructions } from "../standardTx";
import { unsignedTransaction } from "../txs";
import type { AppWallet } from "../wallet/types";

/**
 * The winnings of a resolved market redeemed into the Player's USDC account, then the Repay: the Repay takes what is owed from
 * that account, so the winnings pay it. One transaction, so either the Card comes back with the rest of the winnings in the
 * wallet, or nothing moves.
 */
export async function collectAndRepayInstructions(input: {
  loan: OpenLoan;
  player: Address;
  ruleSet: Address | null;
  market: PmMarket;
  /** The whole winning balance, in outcome-token base units (one each pays one USDC base unit). */
  winnings: bigint;
}): Promise<Instruction[]> {
  const { loan, player, ruleSet, market, winnings } = input;
  return [
    await getPmClaimWinningsInstruction({ player, market, amount: winnings }),
    ...(await reclaimInstructions({ loan, player, ruleSet })),
  ];
}

/** What stays in the wallet from the winnings once the Loan is repaid; nothing when they do not cover it. */
export function netAfterRepay(winnings: bigint, owed: bigint): bigint {
  const left = winnings - owed;
  return left > 0n ? left : 0n;
}

/** Collect the winnings and repay in one approval. A pNFT's transaction is built on our pNFT table and the Card's rule set. */
export async function collectAndRepay(
  wallet: AppWallet,
  loan: OpenLoan,
  bet: { market: PmMarket; winnings: bigint },
): Promise<string> {
  const player = address(wallet.address);
  const tables = loan.standard === "pnft" ? await loadPnftLookupTable() : undefined;
  const build = async (ruleSet: Address | null) =>
    unsignedTransaction(
      player,
      await collectAndRepayInstructions({
        loan,
        player,
        ruleSet,
        market: bet.market,
        winnings: bet.winnings,
      }),
      tables,
    );
  const bytes = loan.standard === "pnft" ? await buildForRuleSet(loan.card, build) : await build(null);
  return sendAndConfirm(await wallet.signTransaction(bytes));
}
