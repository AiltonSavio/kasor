// Cold start of the pack list against the live service: how long before the first full list, and how many requests it
// takes. Read-only apart from the generatePack probes the devnet list makes.
//
//   pnpm exec tsx scripts/pack-cold-start.ts
import { listPacks } from "../src/server/packs";
const real = globalThis.fetch;
const counts: Record<string, number> = {};
globalThis.fetch = (async (url: string, init?: RequestInit) => {
  const u = String(url);
  const key = u.includes("collectorcrypt") ? (u.includes("generatePack") ? "cc generatePack" : u.includes("getAllWinners") ? "cc getAllWinners" : u.includes("getNfts") ? "cc getNfts" : "cc machines") : "other";
  counts[key] = (counts[key] ?? 0) + 1;
  return real(url, init);
}) as typeof fetch;
const t0 = Date.now();
const packs = await listPacks();
console.log("cold start ms", Date.now() - t0);
console.log(packs.map((p) => `$${p.price} ${p.code} core ${p.coreShare === undefined ? "?" : Math.round(p.coreShare * 100) + "%"}`).join(", "));
console.log(counts);
