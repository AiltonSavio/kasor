import { getPmClaimWinningsInstruction, type PmMarket } from "@card-margin/sdk";
import { type Address, address, type Instruction } from "@solana/kit";
import { sendAndConfirm, tokenBalance } from "../chain";
import type { OpenLoan } from "../loans";
import { loadPnftLookupTable } from "../lookupTable";
import { formatUsdc } from "../money";
import { buildForRuleSet } from "../ruleSet";
import { reclaimInstructions } from "../standardTx";
import { TransactionTooLarge, unsignedTransaction } from "../txs";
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

/** The chain and wallet seams of the exit, replaced in tests. */
type ExitDeps = {
  /** The token balance of `owner`'s account for `mint`, read now. */
  balance: (owner: Address, mint: Address) => Promise<bigint>;
  unsigned: typeof unsignedTransaction;
  pnftTable: () => Promise<Record<Address, Address[]>>;
  forRuleSet: typeof buildForRuleSet;
  send: (signed: Uint8Array) => Promise<string>;
};

const chainDeps: ExitDeps = {
  balance: tokenBalance,
  unsigned: unsignedTransaction,
  pnftTable: loadPnftLookupTable,
  forRuleSet: buildForRuleSet,
  send: (signed) => sendAndConfirm(signed),
};

/**
 * Take the winnings and repay in one approval. The redemption is the wallet's: every winning token it holds in this market,
 * from every bet on it, while the Repay is this Card's Loan alone. The balance is read again first, and a balance that is not
 * the one the screen showed stops here, unsigned. The transaction is built without a lookup table and only a pNFT exit that
 * does not fit is built again on our pNFT table, so an unreachable table never stops an exit that fits.
 */
export async function collectAndRepay(
  wallet: AppWallet,
  loan: OpenLoan,
  bet: { market: PmMarket; shown: bigint },
  deps: ExitDeps = chainDeps,
): Promise<string> {
  const player = address(wallet.address);
  const { market } = bet;
  const winning = market.winningSide === 1 ? market.yesMint : market.noMint;
  const winnings = await deps.balance(player, winning);
  if (winnings !== bet.shown) {
    throw new Error(
      `Your winnings on this market changed since this screen read them (now ${formatUsdc(winnings)}). Nothing was signed: check the figures and try again.`,
    );
  }
  const build = async (ruleSet: Address | null) => {
    const instructions = await collectAndRepayInstructions({ loan, player, ruleSet, market, winnings });
    try {
      return await deps.unsigned(player, instructions);
    } catch (e) {
      if (!(e instanceof TransactionTooLarge) || (loan.standard !== "pnft" && loan.standard !== "legacy"))
        throw e;
      return deps.unsigned(player, instructions, await deps.pnftTable());
    }
  };
  const bytes = loan.standard === "pnft" ? await deps.forRuleSet(loan.card, build) : await build(null);
  return deps.send(await wallet.signTransaction(bytes));
}
