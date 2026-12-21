import type { Network } from "@/lib/config";
import { actionsOff, type Draft } from "@/lib/tokenPack/community";
import { pageActions, tokenPageAvailability } from "../tokenPack/pageActions";

export const runnerKey = Symbol.for("kasor.packSplitRunner");

// The runner publishes its slot after taking the lock. A held origin has no timer.
export function publicActions(network: Network, draft: Pick<Draft, "mint" | "actions">) {
  const runner = (globalThis as typeof globalThis & { [runnerKey]?: { timers: unknown[] } })[runnerKey];
  const split =
    pageActions(draft.actions, tokenPageAvailability(network)).split &&
    (runner?.timers.length ?? 0) > 0 &&
    (process.env.PACK_SPLIT_PAGES ?? "").split(",").some((entry) => {
      const mint = entry.trim();
      return mint !== "" && mint === draft.mint;
    });
  return { ...actionsOff, split };
}
