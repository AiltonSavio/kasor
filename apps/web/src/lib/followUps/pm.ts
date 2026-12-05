import { loadMarketTable } from "../lookupTable";
import { PayoutChanged } from "../pm/payoutChanged";
import type { ChoiceOf } from "../ticketChoice";
import type { FollowUp } from "./port";

export const BET_MOVED =
  "The market's price moved before your bet went in, so no bet was placed. Choose the market again.";

const positionOf = (choice: ChoiceOf<"pm">, owner: string) => ({
  market: choice.pm.market,
  side: choice.pm.side,
  title: choice.pm.title,
  end: choice.pm.end,
  owner,
});

/**
 * A prediction-market bet bought inside the Draw transaction, with the Loan's USDC: one approval, and the bet lands with
 * the Loan or not at all. The pending bet is kept before the send, so an answer lost on the way survives a reload.
 */
export const pm: FollowUp<"pm"> = {
  async check({ choice, player, network, config }) {
    const { DEV_LOAN, MAIN_USDC } = await import("../pm/market");
    if (config.usdcMint !== (network === "devnet" ? DEV_LOAN : MAIN_USDC))
      return { ok: false, message: "The Loan currency cannot fund this market." };
    const { prepare } = await import("../pm/position");
    const { buyOrder } = await import("../pm/bets");
    try {
      await prepare(buyOrder(player, choice.pm, choice.principal));
    } catch (e) {
      if (e instanceof PayoutChanged) return { ok: false, message: e.message, chooseAgain: true };
      throw e;
    }
    return { ok: true, choice };
  },
  rider: {
    refused: (logs) =>
      logs.some((line) => line.includes("SlippageExceeded"))
        ? { why: "bet-moved", message: BET_MOVED }
        : undefined,
    ask: (choice) => ({
      swap: { market: choice.pm.market, side: choice.pm.side, minOutput: String(choice.pm.minimum) },
    }),
    async expect(choice, attested) {
      if (!attested.swap)
        throw new Error("The loan the server prepared does not place your bet, so it was not signed.");
      const { readPmMarket } = await import("../pm/bundle");
      const [market, tables] = await Promise.all([
        readPmMarket(choice.pm.market),
        loadMarketTable(attested.swap.table),
      ]);
      return {
        shown: { swap: { market, side: choice.pm.side, minOutput: BigInt(choice.pm.minimum) } },
        tables,
      };
    },
    record: {
      async keep({ ref, choice, owner, attempt }) {
        const { keepAttempt } = await import("../pm/position");
        const kept = keepAttempt(ref, positionOf(choice, owner), {
          signature: attempt.signature,
          lastValidBlockHeight: String(attempt.lastValidBlockHeight),
        });
        if (kept === "busy")
          return {
            ok: false,
            message:
              "Another borrow and bet for this Card is being confirmed, perhaps in another tab, so nothing was sent. Open the Card to see it.",
          };
        if (kept === "unsaved")
          return {
            ok: false,
            message:
              "This browser could not save your bet, so nothing was sent. Free some space in it and try again.",
          };
        return { ok: true };
      },
      async resolve({ ref, choice, owner, attempt, landed }) {
        const { settleAttempt } = await import("../pm/position");
        settleAttempt(
          ref,
          attempt.signature,
          landed ? { ...positionOf(choice, owner), signature: attempt.signature } : null,
        );
      },
    },
  },
};
