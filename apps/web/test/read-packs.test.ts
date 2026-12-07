import { describe, expect, it } from "vitest";
import { readPacks } from "../src/lib/data/readPacks";

const list = { packs: [{ code: "meadow_25" }] };
const refused = () => new Response("error code: 1102", { status: 503 });

function server(answers: (() => Response)[]) {
  const waits: number[] = [];
  let asked = 0;
  const deps = {
    fetch: (async () => {
      const answer = answers[asked++];
      if (!answer) throw new Error("asked too often");
      return answer();
    }) as typeof fetch,
    sleep: async (ms: number) => void waits.push(ms),
  };
  return { deps, waits, asked: () => asked };
}

describe("reading the pack list", () => {
  it("returns the packs of a first good answer without waiting", async () => {
    const s = server([() => Response.json(list)]);
    expect(await readPacks(s.deps)).toEqual(list.packs);
    expect(s.waits).toEqual([]);
  });

  it("asks again after a refused request, a second later then three, so one refusal does not show", async () => {
    const s = server([
      refused,
      () => {
        throw new TypeError("Failed to fetch");
      },
      () => Response.json(list),
    ]);
    expect(await readPacks(s.deps)).toEqual(list.packs);
    expect(s.waits).toEqual([1000, 3000]);
  });

  it("gives up after three refusals", async () => {
    const s = server([refused, refused, refused]);
    await expect(readPacks(s.deps)).rejects.toThrow();
    expect(s.asked()).toBe(3);
  });
});
