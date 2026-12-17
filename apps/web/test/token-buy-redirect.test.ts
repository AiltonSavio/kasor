import { afterEach, expect, it, vi } from "vitest";

const redirect = vi.fn((url: string) => {
  throw new Error(`redirect ${url}`);
});
vi.mock("next/navigation", () => ({ redirect }));

const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const ID = "a".repeat(32);

afterEach(() => redirect.mockClear());

/** Where the old checkout page's address sends a Player now. */
async function landsOn(code: string, query: Record<string, string>): Promise<string | undefined> {
  const { default: Page } = await import("@/app/tokens/[mint]/buy/[code]/page");
  await Page({ params: Promise.resolve({ mint: BONK, code }), searchParams: Promise.resolve(query) }).catch(
    () => undefined,
  );
  return redirect.mock.calls[0]?.[0];
}

it("sends an old link with no checkout to the token page with the Pack chosen", async () => {
  expect(await landsOn("pokemon_25", {})).toBe(`/tokens/${BONK}?pack=pokemon_25`);
  expect(await landsOn("pokemon_25", { from: "mint", design: "page.2" })).toBe(
    `/tokens/${BONK}?pack=pokemon_25`,
  );
});

it("keeps the public button's source", async () => {
  expect(await landsOn("pokemon_25", { source: "button" })).toBe(
    `/tokens/${BONK}?pack=pokemon_25&source=button`,
  );
});

it("carries a checkout to the token page, which waits for its Pack or sends it to its Card", async () => {
  expect(await landsOn("pokemon_25", { session: ID, from: "mint" })).toBe(
    `/tokens/${BONK}?pack=pokemon_25&session=${ID}`,
  );
});

it("drops a malformed checkout id rather than send it on", async () => {
  expect(await landsOn("pokemon_25", { session: "nope" })).toBe(`/tokens/${BONK}?pack=pokemon_25`);
});

it("keeps the referral, so the first visit is still credited", async () => {
  expect(await landsOn("pokemon_25", { ref: "ana" })).toBe(`/tokens/${BONK}?pack=pokemon_25&ref=ana`);
});
