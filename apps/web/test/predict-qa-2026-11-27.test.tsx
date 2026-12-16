import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isCryptoPriceEvent, selectChoices } from "../src/lib/predict/markets";
import { formatContracts } from "../src/lib/predict/view";

it("formats to at most two decimals", () => {
  expect(formatContracts(14_320_000n)).toBe("14.32");
  expect(formatContracts(14_300_000n)).toBe("14.3");
  expect(formatContracts(64_000_000n)).toBe("64");
});

describe("#5 crypto means asset prices", () => {
  const feed = JSON.parse(
    readFileSync(new URL("./fixtures/predict-feed-2026-11-28-vps.json", import.meta.url), "utf8"),
  ) as { events: { eventId: string; metadata: { title: string }; category: string }[] };
  const NOW = 1_796_097_540n;
  const choices = selectChoices(feed.events, { now: NOW, deadline: NOW + 68n * 3600n });
  it("leaves out the public-sale commitments in the archived feed", () => {
    expect(feed.events.some((e) => e.eventId === "POLY-1272833")).toBe(true);
    expect(choices.map((c) => c.eventId)).not.toContain("POLY-1272833");
  });
  it("an untagged title counts only when it names a known asset", () => {
    for (const title of ["Total commitments above $5M", "FDV above $1B one day after launch"])
      expect(isCryptoPriceEvent({ category: "crypto", tags: ["crypto"], metadata: { title } }), title).toBe(
        false,
      );
    expect(
      isCryptoPriceEvent({
        category: "crypto",
        tags: ["crypto"],
        metadata: { title: "Bitcoin above ___ on Friday?" },
      }),
    ).toBe(true);
  });
  it("of every crypto event in the archive, keeps price questions and drops the rest", () => {
    const isPrice = (id: string) => {
      const e = feed.events.find((x) => x.eventId === id);
      if (!e) throw new Error(`${id} is not in the archived feed`);
      return isCryptoPriceEvent(e);
    };
    for (const id of [
      "POLY-1437759",
      "POLY-1292829",
      "POLY-1466746",
      "POLY-1464418",
      "POLY-1466224",
      "POLY-1448501",
    ])
      expect(isPrice(id), id).toBe(true);
    for (const id of [
      "POLY-1272833",
      "POLY-91926",
      "POLY-73902",
      "POLY-264031",
      "POLY-161660",
      "POLY-131229",
      "POLY-34768",
    ])
      expect(isPrice(id), id).toBe(false);
  });
});
