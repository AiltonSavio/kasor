import { afterEach, describe, expect, it, vi } from "vitest";
import { KASOR_RIBBON, ribbonOf, tokenPriceWords } from "@/lib/ribbon";
import { drawTape, TAPE_PX } from "@/lib/rip3d/ring";

const PUNCH = "PuNch1111111111111111111111111111111111pump";

describe("the ribbon's words", () => {
  it("carries the token's ticker, its price and its day's change, as the home strip says them", () => {
    const ribbon = ribbonOf({
      mint: PUNCH,
      symbol: "PUNCH",
      image: "https://coin-images.coingecko.com/punch.png",
      priceUsd: 0.003293,
      change24h: 2.44,
    });
    expect(ribbon.text).toBe("PUNCH $0.003293 +2.4%");
    expect(ribbon.mark).toEqual({ image: "https://coin-images.coingecko.com/punch.png" });
  });

  it("says a price without a change when CoinGecko states none, and no mark without a picture", () => {
    const ribbon = ribbonOf({ mint: PUNCH, symbol: "mihao", priceUsd: 72.1905857312 });
    expect(ribbon.text).toBe("mihao $72.19");
    expect(ribbon.mark).toBeUndefined();
  });

  it("is Kasor's wordmark with no token, and holds no figure", () => {
    expect(KASOR_RIBBON).toEqual({ key: "kasor", text: "Kasor", mark: "kasor" });
  });

  it("is a new tape whenever its words or its token change, and the same tape otherwise", () => {
    const a = ribbonOf({ mint: PUNCH, symbol: "PUNCH", priceUsd: 0.003293 });
    expect(ribbonOf({ mint: PUNCH, symbol: "PUNCH", priceUsd: 0.003293 }).key).toBe(a.key);
    expect(ribbonOf({ mint: PUNCH, symbol: "PUNCH", priceUsd: 0.0033 }).key).not.toBe(a.key);
    expect(ribbonOf({ mint: "Other1111", symbol: "PUNCH", priceUsd: 0.003293 }).key).not.toBe(a.key);
  });

  it("writes any price in plain digits: four figures under a dollar, cents up to a thousand, whole dollars above", () => {
    expect(tokenPriceWords(0.004950286033)).toBe("$0.00495");
    expect(tokenPriceWords(0.0000001234567)).toBe("$0.0000001235");
    expect(tokenPriceWords(0.5)).toBe("$0.50");
    expect(tokenPriceWords(1)).toBe("$1.00");
    expect(tokenPriceWords(72.1905857312)).toBe("$72.19");
    expect(tokenPriceWords(98_765.4)).toBe("$98,765");
  });
});

type Call = [string, ...unknown[]];

/** A 2D context that records what is drawn; text is 10 px a letter at any size. */
function recordingCanvas() {
  const calls: Call[] = [];
  const ctx = new Proxy({ font: "", fillStyle: "", textBaseline: "" } as Record<string, unknown>, {
    get(target, key: string) {
      if (key in target) return target[key];
      if (key === "measureText") return (text: string) => ({ width: text.length * 10 });
      return (...args: unknown[]) => void calls.push([key, ...args]);
    },
    set(target, key: string, value) {
      target[key] = value;
      return true;
    },
  });
  const canvas = { width: 0, height: 0, getContext: () => ctx } as unknown as HTMLCanvasElement;
  return { canvas, calls, texts: () => calls.filter((c) => c[0] === "fillText").map((c) => c[1]) };
}

describe("the ribbon's tape", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("prints the token's mark before each copy of its line, with a dot between copies, across the whole tape", () => {
    const tape = recordingCanvas();
    const mark = { width: 64, height: 64 } as HTMLImageElement;
    drawTape({ key: "punch", text: "PUNCH $0.003293 +2.4%", mark }, "Inter", tape.canvas);
    const texts = tape.texts();
    const images = tape.calls.filter((c) => c[0] === "drawImage");
    expect(texts.filter((t) => t === "PUNCH $0.003293 +2.4%").length).toBeGreaterThan(1);
    expect(images).toHaveLength(texts.filter((t) => t !== "·").length);
    expect(images.every((c) => c[1] === mark)).toBe(true);
    expect(texts.filter((t) => t === "·")).toHaveLength(images.length);
    for (const t of texts) expect(t).not.toMatch(/BTC|ETH|SOL/);
    const xs = tape.calls.filter((c) => c[0] === "drawImage").map((c) => c[2] as number);
    expect(Math.max(...xs)).toBeLessThan(TAPE_PX);
  });

  it("prints Kasor's seal and name when there is no token", () => {
    vi.stubGlobal(
      "Path2D",
      class {
        constructor(readonly d: string) {}
      },
    );
    const tape = recordingCanvas();
    drawTape({ key: "kasor", text: "Kasor", mark: "kasor" }, "Inter", tape.canvas);
    const names = tape.texts().filter((t) => t !== "·");
    expect(names.length).toBeGreaterThan(1);
    expect(new Set(names)).toEqual(new Set(["Kasor"]));
    // The seal is two shapes a copy: its scalloped edge and its K.
    expect(tape.calls.filter((c) => c[0] === "fill")).toHaveLength(2 * names.length);
    expect(tape.calls.some((c) => c[0] === "drawImage")).toBe(false);
  });

  it("is a plain band while the ribbon is not known yet", () => {
    const tape = recordingCanvas();
    drawTape(undefined, "Inter", tape.canvas);
    expect(tape.texts()).toEqual([]);
    expect(tape.calls.filter((c) => c[0] === "fillRect")).toHaveLength(1);
  });
});
