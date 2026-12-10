import { isAddress } from "@solana/kit";
import type { SplitSummary } from "@/lib/packSplit/types";
import { originServer } from "../host";
import { splitReads } from "./runtime";

const ORIGIN_WAIT_MS = 3_000;

/**
 * A split for its shared link's preview: from this server's Pack Split lane, or on the Worker from the Node server that owns
 * it, waiting at most three seconds. Anything unreadable gives undefined, and the preview falls back to Pack Split itself.
 */
export async function readSplitForInvite(address: string): Promise<SplitSummary | undefined> {
  if (!isAddress(address)) return undefined;
  try {
    const reads = splitReads();
    if (reads) return await reads.one(address);
    const origin = originServer();
    if (!origin) return undefined;
    const res = await origin.fetch(
      new Request(`http://origin/api/split/${address}`, { signal: AbortSignal.timeout(ORIGIN_WAIT_MS) }),
    );
    return res.ok ? ((await res.json()) as { split?: SplitSummary }).split : undefined;
  } catch {
    return undefined;
  }
}
