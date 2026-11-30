import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchCardData } from "../src/lib/cardDataClient";
import { fetchRecordPicture } from "../src/lib/cards";
import { fetchRipFacts } from "../src/lib/ripDetails";

const CARD = "BfR29tw1567NMYz28t8Ax3iqU4KkLhLiBDr1YjyTeUnE";
const FACTS = { facts: [{ label: "Year", value: "2001", source: "Collector Crypt" }], fullName: "Machamp" };

/** A fetch that answers when `open` is called, and counts what it was asked. */
function gated(body: unknown, status = 200) {
  const asked: string[] = [];
  let open: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const doFetch = (async (url: RequestInfo | URL) => {
    asked.push(String(url));
    await gate;
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  return { asked, open: () => open(), doFetch };
}

// Review of ticket 54: one Card's screen asked /api/cards/<card>/data four times at once (its facts, its name, its
// figures and the rip's details).
describe("the Card's facts from our own route", () => {
  it("are asked once for everything on screen that wants them at the same moment", async () => {
    const { asked, open, doFetch } = gated(FACTS);
    const together = [1, 2, 3, 4].map(() => fetchCardData(CARD, doFetch));
    open();
    expect(await Promise.all(together)).toEqual([FACTS, FACTS, FACTS, FACTS]);
    expect(asked).toEqual([`/api/cards/${CARD}/data`]);
  });

  it("are asked again once that answer has arrived, and per Card", async () => {
    const first = gated(FACTS);
    first.open();
    await fetchCardData(CARD, first.doFetch);
    const second = gated(FACTS);
    second.open();
    await Promise.all([fetchCardData(CARD, second.doFetch), fetchCardData("AnotherCard", second.doFetch)]);
    expect(second.asked).toEqual([`/api/cards/${CARD}/data`, "/api/cards/AnotherCard/data"]);
  });

  it("are none, without an error, when the route refuses or cannot be reached; the next ask tries again", async () => {
    const refused = gated({ error: "Not found" }, 404);
    refused.open();
    expect(await fetchCardData(CARD, refused.doFetch)).toBeUndefined();
    const down = (async () => {
      throw new TypeError("Failed to fetch");
    }) as typeof fetch;
    expect(await fetchCardData(CARD, down)).toBeUndefined();
    const up = gated(FACTS);
    up.open();
    expect(await fetchCardData(CARD, up.doFetch)).toEqual(FACTS);
  });
});

// Re-review: the request is shared, so one that stalls held everything on screen that asked for that Card.
describe("a request for a Card's facts that gets no answer", () => {
  it("is given up after its time limit, and the next ask starts a new one", async () => {
    const asked: string[] = [];
    const hangs = ((url: RequestInfo | URL, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        asked.push(String(url));
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      })) as typeof fetch;
    const together = [fetchCardData("StalledCard", hangs, 30), fetchCardData("StalledCard", hangs, 30)];
    expect(await Promise.all(together)).toEqual([undefined, undefined]);
    expect(asked).toHaveLength(1);
    const up = gated(FACTS);
    up.open();
    expect(await fetchCardData("StalledCard", up.doFetch)).toEqual(FACTS);
  });
});

describe("the rip's details", () => {
  afterEach(() => vi.useRealTimers());

  it("are the facts when they come in time, and none when the rip has waited long enough", async () => {
    const quick = gated(FACTS);
    quick.open();
    expect(await fetchRipFacts(CARD, 2500, quick.doFetch)).toEqual(FACTS.facts);

    vi.useFakeTimers();
    const slow = gated(FACTS);
    const waiting = fetchRipFacts(CARD, 2500, slow.doFetch);
    await vi.advanceTimersByTimeAsync(2500);
    expect(await waiting).toEqual([]);
    slow.open();
  });
});

describe("the picture address from the record", () => {
  it("is asked of the picture route once for requests that arrive together", async () => {
    const { asked, open, doFetch } = gated({ imageUrl: "https://dq63y5568o1bp.cloudfront.net/a" });
    const together = [
      fetchRecordPicture(CARD, { fetch: doFetch }),
      fetchRecordPicture(CARD, { fetch: doFetch }),
    ];
    open();
    expect(await Promise.all(together)).toEqual([
      "https://dq63y5568o1bp.cloudfront.net/a",
      "https://dq63y5568o1bp.cloudfront.net/a",
    ]);
    expect(asked).toEqual([`/api/cards/${CARD}/picture`]);
  });
});
