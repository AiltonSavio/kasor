// The Core verdicts the app serves without asking Collector Crypt: `scripts/pack-core-report.ts` reads each machine's last
// pulls and a sample of its cards on chain and writes them here, decided by the same rule as a live check (`coreVerdict`).
// Refresh by rerunning the script (`pnpm pack-core`) and committing the JSON. A machine missing from it is checked live.

import type { Network } from "../lib/config";
import type { CoreVerdict } from "../lib/coreShare";
import verdicts from "./pack-core.json";

/** One machine's verdicts: `core` when the Attestor lends against Core assets only, `pnft` when it also takes accepted pNFTs. */
export type CheckedInVerdict = {
  date: string;
  core: CoreVerdict;
  pnft: CoreVerdict;
  /** The share of the pack's pulls that are its franchise (`franchiseShare`), when the sample had any. */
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

/** The checked-in share of a machine's pulls that are its franchise; undefined when it is not listed or had no sample. */
export function checkedInFranchise(
  network: Network,
  code: string,
  table: CheckedInVerdicts = verdicts as CheckedInVerdicts,
): number | undefined {
  return table[network]?.[code]?.franchise;
}
