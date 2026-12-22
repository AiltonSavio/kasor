import { expect, it } from "vitest";
import { type RoomFacts, roomChecks } from "../scripts/journey-evidence";

const [ana, ben, bonk, wif] = ["Ana", "Ben", "Bonk", "Wif"];
const [low, high] = ["LowCard", "HighCard"];
/** BONK's Ana got the $50 Pack and WIF's Ben the $25 one. */
function facts(): RoomFacts {
  const tx = (what: string, usdc: Record<string, bigint> = {}) => ({
    what,
    signature: `sig-${what}`,
    finalized: true,
    failed: false,
    usdc,
  });
  return {
    entry: 37_500_000n,
    prices: [25_000_000n, 50_000_000n],
    seats: [
      { player: ana, mint: bonk },
      { player: ben, mint: wif },
    ],
    before: [300_000_000n, 300_000_000n],
    after: [262_500_000n, 262_500_000n],
    packs: [
      { order: "cc-1", seat: 1, card: low, cents: 1800, owner: ben },
      { order: "cc-2", seat: 0, card: high, cents: 4600, owner: ana },
    ],
    proof: { verified: true, seats: [1, 0] },
    transactions: [
      tx("open", { [ana]: -37_500_000n }),
      tx("join", { [ben]: -37_500_000n }),
      tx("pay0", { vault: 25_000_000n }),
      tx("pay1", { vault: 50_000_000n }),
      tx("assignment"),
      tx("deliver0"),
      tx("deliver1"),
    ],
    vault: "vault",
    shown: [
      ["sig-open", "sig-join", "sig-pay0", "sig-pay1", "sig-assignment", "sig-deliver0", "sig-deliver1"],
      ["sig-open", "sig-join", "sig-pay0", "sig-pay1", "sig-assignment", "sig-deliver0", "sig-deliver1"],
    ],
    added: { [bonk]: 4600, [wif]: 1800 },
    totals: { before: { [bonk]: 1000 }, after: { [bonk]: 5600, [wif]: 1800 } },
  };
}
const failing = (f: RoomFacts) =>
  roomChecks(f)
    .filter((c) => !c.ok)
    .map((c) => c.name);

it("passes a room where each Card reached its Player and scored for its token", () => {
  expect(failing(facts())).toEqual([]);
});
it("adds both Cards to one token when both Players play for it", () => {
  const f = facts();
  f.seats[1].mint = bonk;
  f.added = { [bonk]: 6400 };
  f.totals = { before: { [bonk]: 1000 }, after: { [bonk]: 7400 } };
  expect(failing(f)).toEqual([]);
});
it.each<[string, (f: RoomFacts) => void]>([
  ["each Player paid one Entry", (f) => (f.after[0] -= 37_500_000n)],
  ["two separate orders", (f) => (f.packs[1].order = "cc-1")],
  ["two separate orders", (f) => (f.packs[1].card = low)],
  ["each Pack bought once at its price", (f) => (f.transactions[3].usdc = { vault: 25_000_000n })],
  ["each Pack bought once at its price", (f) => f.transactions.push(f.transactions[2])],
  ["the draw is verified and names these seats", (f) => (f.proof = { verified: false, seats: [1, 0] })],
  ["the draw is verified and names these seats", (f) => (f.proof = { verified: true, seats: [0, 1] })],
  ["each Card is with its Player", (f) => (f.packs[0].owner = ana)],
  ["every transaction is final", (f) => (f.transactions[5].finalized = false)],
  ["every transaction is final", (f) => (f.transactions[5].failed = true)],
  ["both Players see the chain's receipts", (f) => f.shown[1].pop()],
  ["the room scored each Card for its token", (f) => (f.added = { [bonk]: 1800, [wif]: 4600 })],
  ["the weekly totals moved by the score", (f) => (f.totals.after[bonk] = 10_200)],
])("fails %s", (name, spoil) => {
  const f = facts();
  spoil(f);
  expect(failing(f)).toEqual([name]);
});
