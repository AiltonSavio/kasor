import type { Network } from "../lib/config";
import type { CoreVerdict } from "../lib/coreShare";
import verdicts from "./pack-core.json";

export type CheckedInVerdict = {
  date: string;
  core: CoreVerdict;
  pnft: CoreVerdict;
  /** What a Pack Split hands over: Core, pNFT and compressed pulls. Absent from verdicts read before it existed. */
  split?: CoreVerdict;
  franchise?: number;
};
export type CheckedInVerdicts = Record<Network, Record<string, CheckedInVerdict>>;

export function checkedInVerdict(
  network: Network,
  code: string,
  pnftEnabled: boolean,
  table: CheckedInVerdicts = verdicts as CheckedInVerdicts,
): CoreVerdict | undefined {
  const entry = table[network]?.[code];
  return entry && (pnftEnabled ? entry.pnft : entry.core);
}

export function checkedInFranchise(
  network: Network,
  code: string,
  table: CheckedInVerdicts = verdicts as CheckedInVerdicts,
): number | undefined {
  return table[network]?.[code]?.franchise;
}

/**
 * The share of a pack's pulls a Pack Split can hand to its winner: the checked-in verdict that counts Core, pNFT and
 * compressed pulls. It counts a Legacy NFT against the share, so a pack that gives them is under-counted, never
 * over-counted. A verdict read before compressed Cards could be handed over falls back to the Core and pNFT one, which
 * counts them against it.
 */
export function splitHandoverShare(
  network: Network,
  code: string,
  table: CheckedInVerdicts = verdicts as CheckedInVerdicts,
): number | undefined {
  const entry = table[network]?.[code];
  return (entry?.split ?? entry?.pnft)?.share;
}
