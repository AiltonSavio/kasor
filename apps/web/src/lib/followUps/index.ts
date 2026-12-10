import { newSplit } from "./newSplit";
import { type PackExternals, pack } from "./pack";
import { type PerpsExternals, perps } from "./perps";
import { pm } from "./pm";
import type { FollowUps } from "./port";
import { predict } from "./predict";
import { seat } from "./seat";

export type { FollowUp, FollowUps } from "./port";

export type FollowUpExternals = {
  perps?: Partial<PerpsExternals>;
  predict?: Parameters<typeof predict>[0];
  newSplit?: Parameters<typeof newSplit>[0];
  pack?: Partial<PackExternals>;
};

/** Every follow-up's adapter. Exhaustive by type: a kind without an adapter here does not compile. */
export function followUps(x: FollowUpExternals = {}): FollowUps {
  return {
    perps: perps(x.perps),
    predict: predict(x.predict),
    pm,
    seat,
    newSplit: newSplit(x.newSplit),
    pack: pack(x.pack),
  };
}
