import { getPmClaimWinningsInstruction, type PmMarket } from "@kasor/sdk";
import { type Address, address, type Instruction } from "@solana/kit";
import { sendAndConfirm, tokenBalance } from "../chain";
import type { OpenLoan } from "../loans";
import { loadPnftLookupTable } from "../lookupTable";
import { formatUsdc } from "../money";
import { buildForRuleSet } from "../ruleSet";
import { reclaimInstructions } from "../standardTx";
import { TransactionTooLarge, unsignedTransaction } from "../txs";
import type { AppWallet } from "../wallet/types";

export async function collectAndRepayInstructions(input: {
  loan: OpenLoan;
  player: Address;
  ruleSet: Address | null;
  market: PmMarket;
  winnings: bigint;
}): Promise<Instruction[]> {
  const { loan, player, ruleSet, market, winnings } = input;
  return [
    await getPmClaimWinningsInstruction({ player, market, amount: winnings }),
    ...(await reclaimInstructions({ loan, player, ruleSet })),
  ];
}

export function netAfterRepay(winnings: bigint, owed: bigint): bigint {
  const left = winnings - owed;
  return left > 0n ? left : 0n;
}

type ExitDeps = {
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
