import { address } from "@solana/kit";
import { expect, it } from "vitest";
import { changedPoolSettings } from "../scripts/poolSettings";

const [server, other, usdcMint] = [
  "4sN8PnN2ki2W4TFXAfzR645FWs8nimmsYeNtxM8RBK6A",
  "A4ahkivAG4NoZAE8Sy4qv8nn2DU9yoXRQcttuCeGtTJv",
  "Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr",
].map((key) => address(key));
const settings = {
  parties: { server, usdcMint, vaultSigner: other, vaultTreasury: other, collection: other, treasury: other },
  largestPrice: 500_000_000n,
  paused: false,
};

it("changes the pool's server and nothing else", () => {
  expect(changedPoolSettings(settings, { SERVER: other })).toEqual({
    ...settings,
    parties: { ...settings.parties, server: other },
  });
});
it("changes the largest price and nothing else", () => {
  expect(changedPoolSettings(settings, { LARGEST_USDC: "250" })).toEqual({
    ...settings,
    largestPrice: 250_000_000n,
  });
});
it("has nothing to send when the pool already has these settings", () => {
  expect(changedPoolSettings(settings, {})).toBeUndefined();
  expect(changedPoolSettings(settings, { SERVER: server, LARGEST_USDC: "500" })).toBeUndefined();
});
it("refuses a server that is not an address", () => {
  expect(() => changedPoolSettings(settings, { SERVER: "room-server.json" })).toThrow();
});
