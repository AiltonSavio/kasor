import { after } from "next/server";
import {
  answerPackList,
  type Catalogue,
  type CatalogueKeeper,
  catalogueKeeper,
  readCatalogue,
  readFreshCatalogue,
} from "./catalogueStore";
import { publicCatalogue } from "./host";
import { evaluatePacks } from "./packs";

let saved: Catalogue | undefined;
const local = catalogueKeeper({
  read: async () => saved,
  write: async (next: Catalogue) => {
    saved = next;
  },
});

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

/** The shared object, asked again for each call: a Durable Object stub belongs to the request that made it. */
function sharedObject() {
  const object = publicCatalogue();
  if (!object) throw new Error("this request has no catalogue object");
  return object;
}

const shared = (): CatalogueKeeper | undefined =>
  publicCatalogue()
    ? {
        read: () => sharedObject().catalogue(),
        built: (list) => sharedObject().catalogueBuilt(list),
        failed: () => sharedObject().catalogueFailed(),
      }
    : undefined;

export async function catalogue() {
  return readCatalogue(shared() ?? local, buildCatalogue, after);
}

/** The list for a read that judges on it: one older than `maxAgeMs` is rebuilt inside the request. */
export async function freshCatalogue(maxAgeMs: number) {
  return readFreshCatalogue(shared() ?? local, buildCatalogue, after, { maxAgeMs });
}

export function packListResponse() {
  return answerPackList(() => readCatalogue(shared() ?? local, buildCatalogue, after));
}

export async function packsForFirstPaint() {
  return catalogue().catch(() => undefined);
}
