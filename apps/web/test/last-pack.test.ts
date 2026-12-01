// @vitest-environment happy-dom
// Ticket 59: the last pack the Player looked at is a cookie, so the server draws the main page on it from the first HTML.
// It was in sessionStorage, read after load, and the carousel swapped to it once the page was up.
import { beforeEach, describe, expect, it } from "vitest";
import { LAST_PACK_COOKIE, readLastPack, rememberPack } from "../src/lib/lastPack";

beforeEach(() => {
  // biome-ignore lint/suspicious/noDocumentCookie: each test starts with no last pack
  document.cookie = `${LAST_PACK_COOKIE}=; max-age=0; path=/`;
});

describe("the last pack", () => {
  it("is nothing before the Player has looked at a pack", () => {
    expect(readLastPack()).toBeUndefined();
  });

  it("is the pack remembered last, in a cookie the server receives", () => {
    rememberPack("pokemon_25");
    rememberPack("eipokemon_25");
    expect(readLastPack()).toBe("eipokemon_25");
    expect(document.cookie).toContain(`${LAST_PACK_COOKIE}=eipokemon_25`);
  });

  it("keeps a code with characters a cookie cannot hold as they are", () => {
    rememberPack("pack; x=1");
    expect(readLastPack()).toBe("pack; x=1");
  });
});
