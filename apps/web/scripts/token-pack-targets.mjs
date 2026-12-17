// @ts-check

import assert from "node:assert/strict";
import { mintPath } from "../src/lib/routes.ts";

/**
 * @param {string} mint
 * @param {{ code: string, price: number }[]} packs
 * @param {{ id: string, revision: number, draft: { packs: string[], actions?: { split: boolean } } } | null} [page]
 */
export function packTargets(mint, packs, page) {
  const offered = packs.filter((pack) => !page || page.draft.packs.includes(pack.code));
  const pack = offered.find((p) => p.code === "pokemon_25") ?? offered[0];
  assert(pack, "No Pack on sale for this token");
  const at25 = offered.filter((p) => p.price === 25);
  const purchase = at25.find((p) => p.code.includes("onepiece")) ?? at25[0];
  /** @param {string} code */
  const path = (code) => mintPath(mint, code);
  const shelf = path(pack.code);
  return {
    shelf,
    details: mintPath(mint, pack.code, { details: true }),
    purchase: purchase && path(purchase.code),
    split: page?.draft.actions?.split
      ? `/packs/${encodeURIComponent(pack.code)}/split?${new URLSearchParams({
          token: mint,
          design: `${page.id}.${page.revision}`,
          source: "page",
        })}`
      : undefined,
  };
}

/** @param {string} origin */
export async function readPackTargets(origin) {
  const mint = process.env.MINT ?? "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
  const catalogue = await fetch(new URL("/api/packs", origin));
  assert(catalogue.ok, `Pack catalogue answered ${catalogue.status}`);
  const design = await fetch(new URL(`/api/checkout/pages?mint=${encodeURIComponent(mint)}`, origin));
  assert(design.ok || design.status === 404, `Token page answered ${design.status}`);
  const page = design.ok ? await design.json() : null;
  return packTargets(mint, (await catalogue.json()).packs, page);
}
