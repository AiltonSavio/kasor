import { shortAddress } from "@/lib/accountMenu";
import { num, type Row, str } from "../recordFile";
import type { AwardFacts } from "./facts";
import type { SocialStore } from "./store";

export function publicPull(r: Row, notice: number) {
  return {
    id: String(r.public_id),
    mint: String(r.mint),
    pack: String(r.pack),
    card: { address: String(r.address), name: str(r.name), imageUrl: str(r.picture) },
    deliveredAt: Number(r.delivered),
    backfilled: Boolean(r.backfilled),
    wallet: Number(r.delivered) < notice ? "an early buyer" : shortAddress(String(r.wallet)),
    facts: {
      grade: num(r.grade),
      franchise: str(r.franchise),
      character: str(r.character),
      insuredValue: num(r.insured),
    } satisfies AwardFacts,
  };
}

export function readPulls(store: SocialStore | undefined, mint: string, before?: string) {
  if (!store) return [];
  if (before === undefined) return store.list(mint, [Number.MAX_SAFE_INTEGER, ""]);
  const parts = /^(\d{1,16}),([\w-]{43})$/.exec(before);
  if (!parts || !Number.isSafeInteger(Number(parts[1]))) throw new RangeError("Invalid cursor.");
  return store.list(mint, [Number(parts[1]), parts[2]]);
}

export function readPull(store: SocialStore | undefined, publicId: string) {
  return store?.one(publicId) ?? null;
}
