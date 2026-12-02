import { expect, it } from "vitest";
import { tokenImage } from "@/server/coingecko";

it("keeps an https picture from CoinGecko's two image hosts and drops anything else", () => {
  expect(tokenImage("https://coin-images.coingecko.com/coins/images/1/large/a.png")).toBe(
    "https://coin-images.coingecko.com/coins/images/1/large/a.png",
  );
  expect(tokenImage("https://assets.geckoterminal.com/abc")).toBe("https://assets.geckoterminal.com/abc");
  for (const bad of [
    "missing.png",
    "http://coin-images.coingecko.com/a.png",
    "https://evil.example/a.png",
    "https://coin-images.coingecko.com.evil.example/a.png",
    "javascript:alert(1)",
    undefined,
    42,
  ])
    expect(tokenImage(bad)).toBeUndefined();
});
