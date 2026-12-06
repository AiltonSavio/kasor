import { after } from "next/server";
import { type Catalogue, createCatalogue } from "./catalogueStore";
import { publicCatalogue } from "./host";
import { evaluatePacks } from "./packs";

const readLocal = createCatalogue();
let saved: Catalogue | undefined;
const memory = {
  read: async () => saved,
  write: async (next: Catalogue) => {
    saved = next;
  },
};

export async function buildCatalogue() {
  const started = Date.now();
  const result = await evaluatePacks({ requireStatus: true, background: (work) => after(() => work) });
  console.info("Pack catalogue evaluation", {
    ms: Date.now() - started,
    packs: result.packs.length,
    complete: result.complete,
  });
  if (!result.complete) throw new Error("Pack eligibility could not be confirmed");
  return result.packs;
}

export async function catalogue() {
  return publicCatalogue()?.catalogue() ?? readLocal(memory, buildCatalogue, after);
}

export async function packsForFirstPaint() {
  return (await catalogue().catch(() => undefined))?.packs;
}
