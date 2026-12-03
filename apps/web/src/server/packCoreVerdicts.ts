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
