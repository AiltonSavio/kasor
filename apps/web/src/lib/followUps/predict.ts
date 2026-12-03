import { checkBetBeforeLoan, type RunDeps, runBet, saveBet } from "../predictRun";
import type { FollowUp } from "./port";

/** A prediction bet placed after the Draw with what was borrowed. Its terms are checked with the Player first. */
export function predict(deps?: RunDeps): FollowUp<"predict"> {
  return {
    async check({ choice, network, confirm }) {
      const checked = await checkBetBeforeLoan({ pick: choice.pick, network, confirm, deps });
      if (!checked.ok) return { ok: false, message: checked.message, cancelled: checked.cancelled };
      return { ok: true, choice: { ...choice, pick: checked.pick } };
    },
    async after({ choice, ref, reveal, network, wallet, progress, confirm, current, carry }) {
      const placed = await runBet({
        wallet,
        card: ref.card,
        loanNumber: ref.loanNumber,
        cardSeen: { name: reveal.card.name, imageUrl: reveal.card.imageUrl },
        // A try again asks for the terms afresh: the ones accepted before did not hold.
        pick: carry ? { ...choice.pick, accepted: undefined } : choice.pick,
        title: choice.title,
        network,
        available: carry ? choice.pick.amount : choice.principal,
        onProgress: progress,
        confirm,
        deps,
      });
      if (placed.ok) return { ok: true, placed: { bet: placed.bet } };
      // A Player who left stopped the bet themselves: nothing is stored.
      if (!current()) return { ok: false, message: placed.message };
      (deps?.save ?? saveBet)({ kind: "failed", ...ref, owner: wallet.address, message: placed.message });
      return { ok: false, message: placed.message, again: true };
    },
  };
}
