import { OWN_MACHINES, ownMachine } from "../../src/lib/ownMachines";
import { listableOwnMachines, type Pack } from "../../src/lib/packs";

/**
 * One of our machines as the vault's keyed list (`/api/v1/machines`) states it: on, selling, at 2% of its price, with
 * the `bf_poke25` odds and stock of 2026-12-16. Fields as the vault's docs list them.
 */
export const ownMachineAnswer = (code: string, price: number, over: Record<string, unknown> = {}) => ({
  code,
  name: code,
  enabled: true,
  price,
  instantBuyback: 90,
  tierRanges: {
    common: { start: price / 2, end: price },
    uncommon: { start: price, end: price * 2 },
    rare: { start: price * 2, end: price * 5 },
    epic: { start: price * 5, end: price * 100 + 1 },
  },
  partnerFee: price * 0.02,
  targetEv: price * 0.98,
  ev: price * 0.98,
  odds: { common: 0.75, uncommon: 0.2, rare: 0.04, epic: 0.01 },
  stock: { common: 1845, uncommon: 5015, rare: 3252, epic: 1944 },
  lowThreshold: 50,
  low: false,
  sells: true,
  blockedCode: null,
  ...over,
});

/** Every machine in `OWN_MACHINES`, each selling: the list mainnet offers when all of them are up. */
export function everyOwnMachine(): Pack[] {
  const machines = Object.keys(OWN_MACHINES).map((code) =>
    ownMachineAnswer(code, ownMachine(code)?.price ?? 0),
  );
  return listableOwnMachines({ machines }, () => undefined);
}
