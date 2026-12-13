import { describe, expect, it } from "vitest";
import { cardOriginsRead } from "../src/lib/data/checkout";
import { newDataClient } from "../src/lib/data/client";
import { restoreSavedVisit, saveVisit } from "../src/lib/data/savedVisit";
import { tokenTickerRead } from "../src/lib/data/tokenTicker";

const CARLA = "CarlaWallet1111111111111111111111111111111";
const PUNCH = "PunchMint1111111111111111111111111111111111";
const OTHER = "OtherMint1111111111111111111111111111111111";

function device() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
}

describe("Carla's return to Your Cards", () => {
  const origins = [{ card: "HeronCard", session: "s1", token: PUNCH, page: null }];
  const punch = { mint: PUNCH, name: "Punch", symbol: "PUNCH", priceUsd: 0.003293 };

  it("draws her Cards on their token's shelf from the last visit, with the token's name, before anything is read", () => {
    const last = newDataClient();
    last.setQueryData(cardOriginsRead(CARLA).queryKey, origins);
    last.setQueryData(tokenTickerRead(PUNCH).queryKey, punch);
    last.setQueryData(tokenTickerRead(OTHER).queryKey, { ...punch, mint: OTHER });
    const store = device();
    saveVisit(last, store, { version: "v", owner: CARLA });

    const now = newDataClient();
    restoreSavedVisit(now, store, { version: "v", owner: CARLA });
    expect(now.getQueryData(cardOriginsRead(CARLA).queryKey)).toEqual(origins);
    expect(now.getQueryData(tokenTickerRead(PUNCH).queryKey)).toEqual(punch);
    expect(now.getQueryData(tokenTickerRead(OTHER).queryKey)).toBeUndefined();
  });

  it("keeps none of it for another wallet", () => {
    const last = newDataClient();
    last.setQueryData(cardOriginsRead(CARLA).queryKey, origins);
    last.setQueryData(tokenTickerRead(PUNCH).queryKey, punch);
    const store = device();
    saveVisit(last, store, { version: "v", owner: CARLA });

    const now = newDataClient();
    restoreSavedVisit(now, store, { version: "v", owner: "Ben" });
    expect(now.getQueryData(cardOriginsRead(CARLA).queryKey)).toBeUndefined();
    expect(now.getQueryData(tokenTickerRead(PUNCH).queryKey)).toBeUndefined();
  });
});
