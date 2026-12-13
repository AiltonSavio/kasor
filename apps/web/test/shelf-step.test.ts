import { expect, it } from "vitest";
import type { PublicSessionView } from "@/lib/checkout/session";
import { type ShelfFacts, shelfStep } from "@/lib/checkout/shelfStep";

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

it.each<[string, Partial<ShelfFacts>, ReturnType<typeof shelfStep>]>([
  ["keeps an unpaid checkout Ana can still pay into", {}, "stay"],
  ["keeps it with no wallet connected yet", { wallet: undefined }, "stay"],
  ["waits while it is read", { session: undefined }, "stay"],
  ["waits to learn whether another tab holds it", { heldElsewhere: undefined }, "stay"],
  ["lets go of one another tab holds", { heldElsewhere: true }, "drop"],
  ["lets go of one the server refuses", { session: undefined, refused: true }, "drop"],
  ["lets go of another wallet's", { wallet: ben }, "drop"],
  ["lets go of another device's", { holdsSecret: false }, "drop"],
  ["resumes one confirming on arrival", { session: at({ confirming: { code: "pokemon_25" } }) }, "resume"],
  [
    "keeps one confirming after a Rip refused here",
    { session: at({ confirming: { code: "pokemon_25" } }), tried: true },
    "stay",
  ],
  ["resumes a paid one", { session: at({ state: "paid" }), tried: true }, "resume"],
  [
    "resumes a revealed one, even after a Rip here",
    { session: at({ state: "revealed" }), tried: true },
    "resume",
  ],
  ["leaves a rip running here to land", { session: at({ state: "revealed" }), ripping: true }, "stay"],
  ["lets go of a kept one", { session: at({ state: "kept" }) }, "drop"],
  ["lets go of a sold one", { session: at({ state: "sold" }) }, "drop"],
  ["lets go of an abandoned one", { session: at({ state: "abandoned" }) }, "drop"],
])("%s", (_, change, step) => {
  expect(shelfStep(facts(change))).toBe(step);
});
