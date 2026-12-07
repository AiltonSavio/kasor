import type { Pack } from "../packs";

/** How long to wait before asking for the pack list again. One refused request must not read as "no packs". */
const WAITS_MS = [1000, 3000];

type Deps = { fetch?: typeof fetch; sleep?: (ms: number) => Promise<void> };

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** The pack list, asked up to three times. Throws when no answer held one. */
export async function readPacks({ fetch: doFetch = fetch, sleep = pause }: Deps = {}): Promise<Pack[]> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await doFetch("/api/packs", { cache: "no-cache" });
      const body = (await res.json()) as { packs?: Pack[] };
      if (res.ok && body.packs) return body.packs;
      throw new Error("no packs");
    } catch (error) {
      const wait = WAITS_MS[attempt];
      if (wait === undefined) throw error;
      await sleep(wait);
    }
  }
}
