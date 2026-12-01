// The real dependencies of the Pack Split open route (ticket 77). Unset `PACK_SPLIT_SERVER_KEY_FILE` or
// `PACK_SPLIT_RECORDS_FILE` and there are none: the route answers that splits are not available.
import { readFileSync } from "node:fs";
import { fetchSplitConfig, findSplitConfigPda } from "@card-margin/sdk";
import { createKeyPairSignerFromBytes } from "@solana/kit";
import { rpc } from "@/lib/chain";
import { USDC_MINT } from "@/lib/config";
import { currentPacks } from "../packs";
import { mainnetPulls } from "./feed";
import type { OpenSplitDeps } from "./open";
import { splitRecords } from "./records";

let deps: Promise<OpenSplitDeps> | undefined;

export function openSplitDeps(): Promise<OpenSplitDeps> | undefined {
  const keyFile = process.env.PACK_SPLIT_SERVER_KEY_FILE;
  const recordsFile = process.env.PACK_SPLIT_RECORDS_FILE;
  if (!keyFile || !recordsFile) return undefined;
  deps ??= (async () => {
    const server = await createKeyPairSignerFromBytes(
      new Uint8Array(JSON.parse(readFileSync(keyFile, "utf8"))),
    );
    const records = splitRecords(recordsFile);
    const [splitConfig] = await findSplitConfigPda();
    return {
      server,
      usdcMint: USDC_MINT,
      packs: currentPacks,
      pulls: mainnetPulls(),
      splitConfig: async () => {
        const c = (await fetchSplitConfig(rpc, splitConfig)).data;
        return { nextSplitId: c.nextSplitId, maxPot: c.maxPot, paused: c.paused };
      },
      blockhash: async () => (await rpc.getLatestBlockhash({ commitment: "confirmed" }).send()).value,
      putRecord: records.put,
    };
  })();
  return deps;
}
