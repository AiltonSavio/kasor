// What the phone's wallet shows when Kasor asks to connect: its name, the site it is on and its seal, and only this build's
// network. Wallets check the site against the app, and the protocol wants the icon as a path relative to the site.
import { describe, expect, it } from "vitest";
import { mobileWalletIdentity } from "../src/lib/wallet/mobile";

describe("the identity Kasor gives the phone's wallet", () => {
  it("is Kasor, on the site it is served from, with the seal beside it", () => {
    expect(mobileWalletIdentity("https://laptop.example.ts.net:8445")).toEqual({
      name: "Kasor",
      uri: "https://laptop.example.ts.net:8445",
      icon: "brand/kasor-seal-192.png",
    });
  });

  it("names an icon the site serves", async () => {
    const { existsSync } = await import("node:fs");
    const icon = mobileWalletIdentity("https://kasor.example").icon;
    expect(existsSync(new URL(`../public/${icon}`, import.meta.url))).toBe(true);
  });
});
