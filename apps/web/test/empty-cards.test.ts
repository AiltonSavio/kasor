import { expect, it } from "vitest";
import { emptyCardsInvite } from "@/lib/emptyCards";
import { HOME, tokenPath } from "@/lib/routes";

const BONK = "BonkFixtureMint1111111111111111111111111111";
const WIF = "WifFixtureMint11111111111111111111111111111";
const origin = (card: string, token: string | null) => ({ card, session: `s-${card}`, token, page: null });
const tokens = { [BONK]: { name: "Bonk", symbol: "BONK", image: "/bonk.png" } };

it("invites a Player who never held a Card to her first one", () => {
  expect(emptyCardsInvite({ heldBefore: 0, origins: [], tokens: {} })).toEqual({
    heading: "Your first Card goes here",
    action: { label: "Open a Pack", href: HOME },
  });
});

it("says the vault is empty once she has sold", () => {
  expect(emptyCardsInvite({ heldBefore: 3, origins: undefined, tokens: {} }).heading).toBe(
    "No Cards in the vault",
  );
});

it("points back to the token she last ripped, newest origin first", () => {
  const invite = emptyCardsInvite({
    heldBefore: 3,
    origins: [origin("usdc", null), origin("new", BONK), origin("old", WIF)],
    tokens,
  });
  expect(invite.action).toEqual({ label: "Packs for Bonk", href: tokenPath(BONK), token: BONK });
});

it("keeps the plain action until the token's name is read", () => {
  expect(emptyCardsInvite({ heldBefore: 1, origins: [origin("new", WIF)], tokens }).action).toEqual({
    label: "Open a Pack",
    href: HOME,
  });
});
