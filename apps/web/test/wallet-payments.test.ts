import { expect, it } from "vitest";
import { ripStopped, walletPayments } from "@/lib/checkoutRun/walletPayments";
import type { PurchaseView } from "@/server/purchases/service";

const ANA = "D5NeN4JMo5V626KzVop1qZ66HQnCEGVCdt7rCvJ6AKzD";
const BEN = "BBJfvkXYSKKP6ii6rJY2ScQ2qbLrehoAGS2tEHLZ5DPR";
const bought = (over: Partial<PurchaseView> = {}): PurchaseView => ({
  id: "p1",
  revision: 4,
  network: "devnet",
  wallet: ANA,
  packType: "pokemon_25",
  createdAt: 0,
  updatedAt: 0,
  payment: "paid",
  signature: "Pay1",
  chain: { seen: "finalized", error: false },
  locksWallet: false,
  overdue: true,
  ...over,
});
const card = {
  address: "Card1",
  name: "Otter",
  imageUrl: undefined,
  rarity: undefined,
  insuredValue: undefined,
};
const stopped = (purchases: PurchaseView[] | undefined, code = "pokemon_25", connected = true) => {
  const hit = ripStopped(walletPayments(connected ? ANA : undefined, purchases, 0), code);
  return typeof hit === "object" ? hit.id : hit;
};

it("holds Rip back until the wallet's purchase record has answered", () => {
  expect(stopped(undefined)).toBe("unknown");
});

it("offers Rip to a wallet with nothing unresolved, and to a visitor with no wallet", () => {
  expect(stopped([])).toBeUndefined();
  expect(stopped(undefined, "pokemon_25", false)).toBeUndefined();
});

it.each<[string, Partial<PurchaseView>]>([
  ["paid, not opened, no refund recorded, two days on", {}],
  ["accepted and never confirmed", { payment: "accepted", overdue: false, locksWallet: true }],
  ["paid with a Card found but not delivered yet", { card: { ...card, final: false } }],
])("holds Rip back for the same Pack: %s", (_, over) => {
  expect(stopped([bought(over)])).toBe("p1");
});

it("holds back another Pack only while the payment holds the wallet lock", () => {
  expect(stopped([bought({ locksWallet: true, overdue: false })], "onepiece_50")).toBe("p1");
  expect(stopped([bought()], "onepiece_50")).toBeUndefined();
});

it.each<[string, Partial<PurchaseView>]>([
  ["its Card is delivered", { card: { ...card, final: true } }],
  ["its refund is recorded", { resolution: "refunded", resolutionSignature: "Refund1" }],
  ["the chain finalized it as failed", { payment: "failed" }],
  ["the chain proved it expired", { payment: "expired" }],
  ["it was never signed", { payment: "unsigned" }],
])("offers Rip again once %s", (_, over) => {
  expect(stopped([bought(over)])).toBeUndefined();
});

it("is not stopped by another wallet's payment", () => {
  expect(stopped([bought({ wallet: BEN })])).toBeUndefined();
});

it("holds every Pack for a payment whose Pack type is not on record", () => {
  expect(stopped([bought({ packType: null })], "onepiece_50")).toBe("p1");
});
