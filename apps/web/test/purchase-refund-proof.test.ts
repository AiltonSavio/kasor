import { expect, it } from "vitest";
import { refundNamed, refundProof } from "@/server/purchases/refund";

const ANA = "AnaWallet";
const TREASURY = "Treasury";
const paid = { wallet: ANA, mint: "usdc", amount: 25_000_000, paidSlot: 1000, signature: "payment" };
const balance = (accountIndex: number, owner: string, amount: number, mint = "usdc") => ({
  accountIndex,
  owner,
  mint,
  uiTokenAmount: { amount: String(amount) },
});
/** Collector Crypt's account pays Ana's token account 25 USDC; Collector Crypt's wallet signs. */
const refund = (change: Record<string, unknown> = {}, meta: Record<string, unknown> = {}) => ({
  slot: 2000,
  transaction: {
    message: {
      accountKeys: [
        { pubkey: "Gacha", signer: true },
        { pubkey: TREASURY, signer: false },
        { pubkey: "AnaUsdc", signer: false },
      ],
    },
  },
  meta: {
    err: null,
    logMessages: [],
    preTokenBalances: [balance(1, "Gacha", 900_000_000), balance(2, ANA, 5_000_000)],
    postTokenBalances: [balance(1, "Gacha", 875_000_000), balance(2, ANA, 30_000_000)],
    ...meta,
  },
  ...change,
});
const proof = (tx: unknown, purchase = paid) => refundProof(tx, purchase, [TREASURY]);

it("accepts Collector Crypt's account paying the Pack's price into Ana's own token account", () => {
  expect(proof(refund())).toEqual({ ok: true });
});

it.each([
  ["a transaction the chain does not have", null, "no finalized transaction"],
  ["one that failed", refund({}, { err: { InstructionError: [0, "Custom"] } }), "failed"],
  ["one whose outcome is not stated", refund({}, { err: undefined }), "failed"],
  ["one from before the payment", refund({ slot: 1000 }), "not after the payment"],
  [
    "one Ana signed herself, such as a swap",
    refund({
      transaction: {
        message: {
          accountKeys: [
            { pubkey: ANA, signer: true },
            { pubkey: TREASURY, signer: false },
            { pubkey: "AnaUsdc", signer: false },
          ],
        },
      },
    }),
    "buyer signed",
  ],
  [
    "a buyback's payout",
    refund({}, { logMessages: ['Program log: Memo (len 44): "cc-1:buyback"'] }),
    "buyback",
  ],
  [
    "one that pays her less than the Pack's price",
    refund({}, { postTokenBalances: [balance(1, "Gacha", 880_000_000), balance(2, ANA, 25_000_000)] }),
    "did not gain",
  ],
  [
    "one that pays another wallet",
    refund(
      {},
      {
        preTokenBalances: [balance(1, "Gacha", 900_000_000), balance(2, "Ben", 0)],
        postTokenBalances: [balance(1, "Gacha", 875_000_000), balance(2, "Ben", 25_000_000)],
      },
    ),
    "did not gain",
  ],
  [
    "one that pays her in another token",
    refund(
      {},
      {
        preTokenBalances: [balance(1, "Gacha", 900_000_000, "other"), balance(2, ANA, 0, "other")],
        postTokenBalances: [balance(1, "Gacha", 875_000_000, "other"), balance(2, ANA, 25_000_000, "other")],
      },
    ),
    "did not gain",
  ],
  [
    "an account handed to her with money already in it",
    refund(
      {},
      {
        preTokenBalances: [balance(1, "Gacha", 900_000_000), balance(2, "Ben", 25_000_000)],
        postTokenBalances: [balance(1, "Gacha", 875_000_000), balance(2, ANA, 25_000_000)],
      },
    ),
    "did not gain",
  ],
])("refuses %s", (_, tx, why) => {
  expect(proof(tx)).toEqual({ ok: false, why: expect.stringContaining(why) });
});

it("refuses money that did not leave Collector Crypt's account", () => {
  expect(refundProof(refund(), paid, ["Elsewhere"])).toEqual({
    ok: false,
    why: expect.stringContaining("did not leave"),
  });
});

it("refuses a purchase whose payment slot is not known", () => {
  expect(proof(refund(), { ...paid, paidSlot: null as unknown as number })).toMatchObject({ ok: false });
});

const status = (pack: Record<string, unknown>) => ({
  memo: "cc-1",
  pack: {
    wallet: ANA,
    transaction_signature: "payment",
    status: "confirmed",
    refunded: true,
    refund_transaction_signature: "refund",
    ...pack,
  },
});

it("reads the refund Collector Crypt names for Ana's own payment", () => {
  expect(refundNamed(status({}), paid)).toBe("refund");
});

it.each([
  ["not refunded", status({ refunded: null, refund_transaction_signature: null })],
  ["refunded with no signature", status({ refund_transaction_signature: null })],
  ["another payment", status({ transaction_signature: "other" })],
  ["another wallet", status({ wallet: "Ben" })],
  ["the payment named as its own refund", status({ refund_transaction_signature: "payment" })],
  ["refunded said as a word", status({ refunded: "true" })],
  ["no pack", { memo: "cc-1", pack: null }],
  ["not an object", "refunded"],
])("reads no refund from an answer that says %s", (_, body) => {
  expect(refundNamed(body, paid)).toBeUndefined();
});
