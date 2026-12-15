import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OwnedScreen } from "../src/components/OwnedScreen";
import { cardDataRead } from "../src/lib/data/cards";
import { newDataClient } from "../src/lib/data/client";
import type { Reveal } from "../src/lib/flow";
import { isJustRipped, justRippedPurchase, markJustRipped, takeJustRipped } from "../src/lib/justRipped";
import { withData } from "./helpers/dataRoot";

const reveal: Reveal = {
  packType: "onepiece_50",
  buyback: 51_000_000n,
  buybackEndsAt: undefined,
  card: {
    address: "So11111111111111111111111111111111111111112",
    name: "Luffy",
    imageUrl: "",
    insuredValue: 60,
    rarity: "Common",
  },
};
const memory = () => {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
};
const buttons = (html: string) =>
  [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((m) => m[1]?.replace(/<[^>]+>/g, "").trim());

describe("right after a rip the Card offers three choices", () => {
  const props = {
    reveal,
    canAct: true,
    lending: { borrow: true, ripAgain: true },
    onSell: () => {},
    onBorrow: () => {},
    onKeep: () => {},
  };

  it("Keep, Sell and Borrow", () => {
    const labels = buttons(renderToStaticMarkup(withData(<OwnedScreen {...props} justRipped />)));
    expect(labels.some((l) => l === "Keep")).toBe(true);
    expect(labels.some((l) => l?.startsWith("Sell for"))).toBe(true);
    expect(labels.some((l) => l?.startsWith("Borrow"))).toBe(true);
  });

  it("a Card opened later from Your Cards keeps its two actions, without Keep", () => {
    const labels = buttons(renderToStaticMarkup(withData(<OwnedScreen {...props} />)));
    expect(labels.some((l) => l === "Keep")).toBe(false);
    expect(labels.some((l) => l?.startsWith("Sell for"))).toBe(true);
    expect(labels.some((l) => l?.startsWith("Borrow"))).toBe(true);
  });

  it("Keep is not offered where no Keep is wired (nothing to confirm)", () => {
    const labels = buttons(
      renderToStaticMarkup(withData(<OwnedScreen {...props} onKeep={undefined} justRipped />)),
    );
    expect(labels.some((l) => l === "Keep")).toBe(false);
  });
});

describe("the rip leaves a one-time flag for the Card it delivered", () => {
  it("is true once for that Card and never for another Card, a reload or a later visit", () => {
    const store = memory();
    markJustRipped(store, "CardA", "Ana");
    expect(takeJustRipped(store, "CardB", "Ana")).toBe(false);
    expect(takeJustRipped(store, "CardA", "Ana")).toBe(true);
    expect(takeJustRipped(store, "CardA", "Ana")).toBe(false);
  });

  it("the Card's screen can ask whether it was just ripped without using the flag up", () => {
    const store = memory();
    markJustRipped(store, "CardA", "Ana");
    expect(isJustRipped(store, "CardA", "Ana")).toBe(true);
    expect(isJustRipped(store, "CardB", "Ana")).toBe(false);
    expect(takeJustRipped(store, "CardA", "Ana")).toBe(true);
    expect(isJustRipped(store, "CardA", "Ana")).toBe(false);
  });

  it("belongs to the wallet that ripped: after a wallet switch Ben is not told Ana's Card was just ripped", () => {
    const store = memory();
    markJustRipped(store, "CardA", "Ana");
    expect(isJustRipped(store, "CardA", "Ben")).toBe(false);
    expect(takeJustRipped(store, "CardA", "Ben")).toBe(false);
    expect(isJustRipped(store, "CardA", undefined)).toBe(false);
    expect(takeJustRipped(store, "CardA", "Ana")).toBe(true);
  });

  it("remembers which Purchase the rip was, for that wallet and Card only", () => {
    const store = memory();
    markJustRipped(store, "CardA", "Ana", "purchase-1");
    expect(justRippedPurchase(store, "CardA", "Ana")).toBe("purchase-1");
    expect(justRippedPurchase(store, "CardA", "Ben")).toBeUndefined();
    expect(justRippedPurchase(store, "CardB", "Ana")).toBeUndefined();
    markJustRipped(store, "CardB", "Ana");
    expect(justRippedPurchase(store, "CardB", "Ana")).toBeUndefined();
    markJustRipped(store, "CardZ", "Ben", "purchase-ben");
    expect(justRippedPurchase(store, "CardA", "Ana")).toBe("purchase-1");
    expect(justRippedPurchase(store, "CardZ", "Ben")).toBe("purchase-ben");
  });

  it("survives blocked storage: no flag, the usual two actions", () => {
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    expect(() => markJustRipped(blocked, "A", "Ana")).not.toThrow();
    expect(isJustRipped(blocked, "A", "Ana")).toBe(false);
    expect(takeJustRipped(blocked, "A", "Ana")).toBe(false);
  });
});

it("keeps all three Reveal facts on the landed Card, even without a Set", () => {
  const client = newDataClient();
  client.setQueryData(cardDataRead(reveal.card.address).queryKey, () => ({
    facts: [
      { label: "Year", value: "2026", source: "Collector Crypt" },
      { label: "Grade", value: "Gem MT 10", source: "Collector Crypt" },
    ],
  }));
  const html = renderToStaticMarkup(
    withData(
      <OwnedScreen
        reveal={reveal}
        justRipped
        canAct
        lending={{ borrow: true, ripAgain: true }}
        onSell={() => {}}
      />,
      client,
    ),
  );
  expect(html).toContain("2026");
  expect(html).toContain("Gem MT 10");
  expect(html).toContain("Common");
});
