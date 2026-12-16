import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getBase58Decoder } from "@solana/kit";
import { delegationMemo } from "@/lib/tokenPack/control";
import type { Rpc } from "@/server/tokenVerdicts";
import { syntheticClassic } from "./chainOwnership";
import { draft } from "./tokenCreator";

const memoDir = join(import.meta.dirname, "../fixtures/control/squads-memo");
export const squads = JSON.parse(readFileSync(join(memoDir, "multisig.json"), "utf8"));
const recorded = JSON.parse(readFileSync(join(memoDir, "delegation.json"), "utf8")).transaction;

/** The recorded delegation with its memo text rewritten to name `who` for the test's mint, at `slot`. */
export function memo(who: string, slot: number) {
  const tx = structuredClone(recorded);
  const data = getBase58Decoder().decode(Buffer.from(delegationMemo(draft.mint, who)));
  tx.meta.innerInstructions[0].instructions[0].data = data;
  tx.slot = slot;
  return tx;
}
/** A classic token whose update authority is the devnet multisig's vault, and the memo transactions by signature. */
export function vaultChain(memos: Record<string, unknown>): Rpc {
  return async (method, params) => {
    if (method === "getTransaction") return memos[params[0] as string] ?? null;
    const keys = params[0] as string[];
    if (keys.length === 5) return { value: syntheticClassic(keys[1], squads.vault) };
    return { value: keys.map((key) => (key === squads.multisig ? squads.account : null)) };
  };
}
