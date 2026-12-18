import { expect, it } from "vitest";
import type { PublicSessionView } from "@/lib/checkout/session";
import { TIMED_OUT } from "@/lib/checkout/tokenJourney";
import { openingStep, type ShelfFacts, shelfStep } from "@/lib/checkoutRun/shelfStep";
import { UNCONFIRMED } from "@/lib/flow";

const ana = "D5NeN4JMo5V626KzVop1qZ66HQnCEGVCdt7rCvJ6AKzD";
const ben = "BBJfvkXYSKKP6ii6rJY2ScQ2qbLrehoAGS2tEHLZ5DPR";
const opened: PublicSessionView = {
  id: "a".repeat(32),
  kind: "public",
  state: "opened",
  wallet: ana,
  destination: null,
  source: "direct",
  packs: ["pokemon_25"],
};
const facts = (change: Partial<ShelfFacts> = {}): ShelfFacts => ({
  session: opened,
  refused: false,
  heldElsewhere: false,
  holdsSecret: true,
  wallet: ana,
  ripping: false,
  tried: false,
  ...change,
});
const at = (change: Partial<PublicSessionView>) => ({ ...opened, ...change }) as PublicSessionView;
const card = { address: "Card1", name: "Glimmer Otter PSA 9", imageUrl: null };
const stuck = { kind: "not-covered" as const, tryUntil: 7_200_000, refundBy: 11_400_000 };

it.each<[string, Partial<ShelfFacts>, ReturnType<typeof shelfStep>]>([
  ["keeps an unpaid checkout Ana can still pay into", {}, "stay"],
  ["keeps it with no wallet connected yet", { wallet: undefined }, "stay"],
  ["waits while it is read", { session: undefined }, "stay"],
  ["waits to learn whether another tab holds it", { heldElsewhere: undefined }, "stay"],
  ["lets go of one another tab holds", { heldElsewhere: true }, "drop"],
  ["lets go of one the server refuses", { session: undefined, refused: true }, "drop"],
  ["lets go of another wallet's", { wallet: ben }, "drop"],
  ["lets go of another device's", { holdsSecret: false }, "drop"],
  [
    "waits here for one confirming on arrival",
    { session: at({ confirming: { code: "pokemon_25" } }) },
    "wait",
  ],
  [
    "keeps one confirming after a Rip refused here",
    { session: at({ confirming: { code: "pokemon_25" } }), tried: true },
    "stay",
  ],
  ["waits here for a paid one", { session: at({ state: "paid" }) }, "wait"],
  [
    "stays with a paid one whose Pack cannot open now: the shelf says why",
    { session: at({ state: "paid", stuck }) },
    "stay",
  ],
  [
    "stays with a paid one a Rip or a wait here gave up on",
    { session: at({ state: "paid" }), tried: true },
    "stay",
  ],
  [
    "sends a revealed one to its Card, even after a Rip here",
    { session: at({ state: "revealed", card }), tried: true },
    "resume",
  ],
  ["waits for a revealed one's Card to be read", { session: at({ state: "revealed" }) }, "stay"],
  ["leaves a rip running here to land", { session: at({ state: "revealed", card }), ripping: true }, "stay"],
  ["sends a kept one to its Card's receipt", { session: at({ state: "kept", card }) }, "resume"],
  ["sends a sold one to its Card's receipt", { session: at({ state: "sold", card }) }, "resume"],
  ["lets go of a kept one with no Card", { session: at({ state: "kept" }) }, "drop"],
  ["lets go of a sold one with no Card", { session: at({ state: "sold" }) }, "drop"],
  ["lets go of an abandoned one", { session: at({ state: "abandoned" }) }, "drop"],
])("%s", (_, change, step) => {
  expect(shelfStep(facts(change))).toBe(step);
});

const confirming = at({ confirming: { code: "pokemon_25" } });
const notOpened = { kind: "not-opened" as const, tryUntil: 7_200_000, refundBy: 11_400_000 };
it.each<[string, Partial<ShelfFacts>, ReturnType<typeof shelfStep>]>([
  ["keeps Ana's paid Pack in a second tab", { session: at({ state: "paid" }), heldElsewhere: true }, "stay"],
  [
    "keeps her paid Pack that did not open in a second tab",
    { session: at({ state: "paid", stuck: notOpened }), heldElsewhere: true },
    "stay",
  ],
  ["keeps her payment being confirmed in a second tab", { session: confirming, heldElsewhere: true }, "stay"],
  [
    "keeps her paid Pack on a device that holds no secret for it",
    { session: at({ state: "paid", stuck: notOpened }), holdsSecret: false },
    "stay",
  ],
  [
    "keeps her paid Pack with no wallet connected",
    { session: at({ state: "paid" }), wallet: undefined, tried: true },
    "stay",
  ],
  ["is not Ben's to recover: her paid Pack", { session: at({ state: "paid" }), wallet: ben }, "drop"],
  ["is not Ben's to recover: her payment being confirmed", { session: confirming, wallet: ben }, "drop"],
  [
    "lets go of her refunded Pack in a second tab",
    { session: at({ state: "paid", stuck: { kind: "refunded", refund: "Refund1" } }), heldElsewhere: true },
    "drop",
  ],
  [
    "lets go of her written-off Pack in a second tab: the server holds her wallet for it no longer",
    { session: at({ state: "paid", stuck: { kind: "checking" } }), heldElsewhere: true },
    "drop",
  ],
])("an unresolved payment %s", (_, change, step) => {
  expect(shelfStep(facts(change))).toBe(step);
});

const card1 = { address: "Card1", name: "Glimmer Otter PSA 9", imageUrl: null };
it.each<[string, Partial<PublicSessionView>, ReturnType<typeof openingStep>]>([
  [
    "confirms a payment on its way",
    { confirming: { code: "pokemon_25" } },
    { kind: "stage", stage: "confirming" },
  ],
  ["opens a paid Pack", { state: "paid" }, { kind: "stage", stage: "opening" }],
  ["ends for a paid Pack that cannot open now", { state: "paid", stuck }, { kind: "ended" }],
  ["hands over the Card once it is known", { state: "revealed", card: card1 }, { kind: "card", card: card1 }],
  ["hands over a Card kept or sold meanwhile", { state: "sold", card: card1 }, { kind: "card", card: card1 }],
  ["ends a payment no longer on its way", {}, { kind: "ended", message: UNCONFIRMED }],
  ["ends a checkout that timed out", { state: "abandoned" }, { kind: "ended", message: TIMED_OUT }],
])("the wait over the token page %s", (_, change, step) => {
  expect(openingStep(at(change))).toEqual(step);
});
