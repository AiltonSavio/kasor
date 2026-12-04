import type { Network } from "../lib/config";
import type { CoreVerdict } from "../lib/coreShare";
import verdicts from "./pack-core.json";

export type CheckedInVerdict = {
  date: string;
  core: CoreVerdict;
  pnft: CoreVerdict;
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
 * The share of a pack's pulls a Pack Split can hand to its winner: the checked-in verdict that counts Core and pNFT Cards.
 * It counts a Legacy NFT against the share, so a pack that gives them is under-counted, never over-counted; a compressed
 * NFT, which no split instruction moves, counts against it too, and a pack where one was seen has no share.
 */
export function splitHandoverShare(
  network: Network,
  code: string,
  table: CheckedInVerdicts = verdicts as CheckedInVerdicts,
): number | undefined {
  return checkedInVerdict(network, code, true, table)?.share;
}
