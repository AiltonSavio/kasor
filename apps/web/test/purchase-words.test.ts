import { describe, expect, it } from "vitest";
import {
  cardArriving,
  deliveredCard,
  deliveredRead,
  leftTheWallet,
  mergePurchases,
  moneyMustWait,
  purchaseNotice,
  ripPurchaseMessage,
  serverCards,
  unfinishedPurchase,
} from "../src/lib/purchaseWords";
import { CARD, view, withCard } from "./support/packServer";

const NOW = 1_000_000;

describe("the sentence for a purchase", () => {
  it("is 'still being confirmed' until the payment is seen confirmed without error", () => {
    expect(purchaseNotice(view(), NOW)?.text).toBe(
      "Your last pack is still being confirmed. If the payment went through, it will appear here as soon as the vault opens it.",
    );
    expect(purchaseNotice(view({ chain: { seen: "confirmed", error: true } }), NOW)?.text).toMatch(
      /still being confirmed/,
    );
  });

  it("is 'payment is confirmed' once it is, and shows the payment after ten minutes", () => {
    const confirmed = view({ chain: { seen: "confirmed", error: false }, signature: "sig", acceptedAt: NOW });
    expect(purchaseNotice(confirmed, NOW + 60_000)).toEqual({
      text: "Your last payment is confirmed. The pack will appear here as soon as the vault opens it.",
      signature: undefined,
    });
    expect(purchaseNotice({ ...confirmed, payment: "paid" }, NOW + 11 * 60_000)).toMatchObject({
      signature: "sig",
    });
  });

  it("names a refunded pack with the refund's link, and one Kasor looks into with the payment's", () => {
    const paid = view({ payment: "paid", signature: "sig", locksWallet: false, overdue: true });
    expect(purchaseNotice({ ...paid, stuck: { kind: "refunded", refund: "refund" } }, NOW)).toEqual({
      text: "The vault refunded this pack.",
      signature: "refund",
    });
    expect(purchaseNotice({ ...paid, stuck: { kind: "checking" } }, NOW)).toEqual({
      text: "The vault did not open this pack in time. We are checking with it. Keep your payment's link:",
      signature: "sig",
    });
  });

  describe("a paid Pack that has not opened", () => {
    // 2026-12-16 12:00 UTC: tries until 14:00, refund by 15:10.
    const made = Date.UTC(2026, 11, 16, 12, 0);
    const times = { tryUntil: made + 2 * 3_600_000, refundBy: made + 190 * 60_000 };
    const paid = view({ payment: "paid", signature: "sig", createdAt: made });
    const utc = { timeZone: "UTC" };

    it("says the machine is out of Cards, until when it is tried, and when the money comes back", () => {
      const stuck = { ...paid, stuck: { kind: "not-covered" as const, ...times } };
      expect(purchaseNotice(stuck, made + 60_000, utc)).toEqual({
        text: "The machine is out of Cards right now, so your Pack is not opened yet. We keep trying until 14:00. If it stays closed, your payment comes back automatically by about 15:10, to the account that paid, as long as that account is still open. Your payment:",
        signature: "sig",
      });
    });

    it("says it was not opened in time, and when the money comes back", () => {
      const stuck = {
        ...paid,
        overdue: true,
        locksWallet: false,
        stuck: { kind: "not-opened" as const, ...times },
      };
      expect(purchaseNotice(stuck, made + 2.5 * 3_600_000, utc)).toEqual({
        text: "Your Pack was paid for but could not be opened in time. Your payment comes back automatically by about 15:10, to the account that paid, as long as that account is still open. Your payment:",
        signature: "sig",
      });
    });

    it("once the refund's time has passed, says it was due and whom to write to", () => {
      const stuck = { ...paid, overdue: true, stuck: { kind: "not-opened" as const, ...times } };
      expect(purchaseNotice(stuck, made + 200 * 60_000, utc)?.text).toBe(
        "Your Pack was paid for but could not be opened in time. Its payment was due back by about 15:10, to the account that paid. If it has not arrived, write to hello@kasor.app. Your payment:",
      );
    });

    it("names the day when the time is not today", () => {
      const late = Date.UTC(2026, 11, 16, 22, 30);
      const stuck = {
        ...paid,
        createdAt: late,
        stuck: {
          kind: "not-covered" as const,
          tryUntil: late + 2 * 3_600_000,
          refundBy: late + 190 * 60_000,
        },
      };
      const text = purchaseNotice(stuck, late + 60_000, utc)?.text;
      expect(text).toContain("We keep trying until Thu 17 Dec, 00:30.");
      expect(text).toContain("by about Thu 17 Dec, 01:40,");
    });
  });

  it("says nothing once the Card is there, delivered or still being finalized", () => {
    expect(purchaseNotice(withCard(), NOW)).toBeUndefined();
    expect(purchaseNotice(withCard("https://x/a", false), NOW)).toBeUndefined();
    expect(purchaseNotice({ ...withCard(), overdue: true }, NOW)).toBeUndefined();
  });

  it("never uses a word a Player must not read", () => {
    const states = [
      view(),
      view({ payment: "paid" }),
      view({ payment: "paid", overdue: true }),
      view({ payment: "paid", resolution: "written-off", overdue: true }),
    ];
    for (const state of states)
      expect(purchaseNotice(state, NOW)?.text).not.toMatch(
        /forfeit|pNFT|Core|Metaplex|Draw|Reclaim|simulated|memo/i,
      );
  });
});

describe("the one message after a rip returns to the Pack screen", () => {
  const unanswered = {
    purchaseId: view().id,
    message: "We could not confirm this payment yet. Check Your Cards in a moment before you try again.",
  };
  it("keeps the unanswered submit visible until the server knows about that payment", () => {
    expect(ripPurchaseMessage(view({ payment: "unsigned" }), unanswered, NOW)).toEqual({
      error: unanswered.message,
    });
    expect(ripPurchaseMessage(undefined, unanswered, NOW)).toEqual({ error: unanswered.message });
    const paid = view({ payment: "paid" });
    expect(ripPurchaseMessage(paid, unanswered, NOW)).toEqual({ hint: purchaseNotice(paid, NOW)?.text });
  });

  it("uses the last Purchase's specific notice after a reservation finds it still opening", () => {
    const paid = view({ payment: "paid" });
    expect(ripPurchaseMessage(paid, "Your last pack is still opening.", NOW)).toEqual({
      hint: purchaseNotice(paid, NOW)?.text,
    });
    expect(ripPurchaseMessage({ ...paid, id: "another" }, unanswered, NOW)).toEqual({
      error: unanswered.message,
    });
  });

  it("prioritizes a pending Purchase over a balance read error", () => {
    const paid = view({ payment: "paid" });
    const balanceError = "Could not read your USDC balance. Try again in a moment.";
    expect(ripPurchaseMessage(paid, undefined, NOW, balanceError)).toEqual({
      hint: purchaseNotice(paid, NOW)?.text,
    });
    expect(ripPurchaseMessage(undefined, undefined, NOW, balanceError)).toEqual({ error: balanceError });
  });

  it("explains the locked Rip while a delivered Card waits for finality", () => {
    const pending = withCard("https://example.com/card", false);
    expect(ripPurchaseMessage(pending, undefined, NOW)).toEqual({ hint: "Your last pack is still opening." });
    expect(ripPurchaseMessage(pending, unanswered, NOW)).toEqual({
      hint: "Your last pack is still opening.",
    });
  });

  it("shows the expiry verdict alone even if the last list still has a pending Purchase", () => {
    const expired = "Nothing was paid. Your pack was not bought.";
    expect(ripPurchaseMessage(view(), expired, NOW)).toEqual({ error: expired });
  });
});

describe("what counts as unfinished, and which Cards the server knows", () => {
  it("a payment in flight and a paid pack with no Card are unfinished; a Card or a resolution is not", () => {
    expect(unfinishedPurchase(view())).toBe(true);
    expect(unfinishedPurchase(view({ payment: "paid", overdue: true, locksWallet: false }))).toBe(true);
    expect(unfinishedPurchase(withCard())).toBe(false);
    expect(unfinishedPurchase(view({ payment: "paid", resolution: "refunded" }))).toBe(false);
  });

  it("lists the server's Cards that the screen does not already show", () => {
    const list = [withCard(), view()];
    expect(serverCards(list, new Set())).toEqual([
      { address: CARD, name: "Zoro", imageUrl: "https://x/a", final: true },
    ]);
    expect(serverCards(list, new Set([CARD]))).toEqual([]);
  });
});

describe("answers out of order", () => {
  const fresh = { network: "devnet", wallet: "Ana", seq: 9, purchases: [view()] };
  it("keeps the newer list when an older one arrives late, so an old empty list cannot erase a pending pack", () => {
    expect(mergePurchases(fresh, { ...fresh, seq: 4, purchases: [] }, "Ana", "devnet")).toBe(fresh);
    const newer = { ...fresh, seq: 12, purchases: [] };
    expect(mergePurchases(fresh, newer, "Ana", "devnet")).toBe(newer);
    expect(mergePurchases(undefined, fresh, "Ana", "devnet")).toBe(fresh);
  });
  it("drops an answer for another wallet or network", () => {
    expect(mergePurchases(fresh, { ...fresh, seq: 20, wallet: "Ben" }, "Ana", "devnet")).toBe(fresh);
    expect(mergePurchases(undefined, { ...fresh, network: "mainnet" }, "Ana", "devnet")).toBeUndefined();
  });
});

describe("a Card whose delivery is not final yet", () => {
  it("is arriving: Sell and Borrow wait for it; a delivered Card, another Card and an unknown list are not", () => {
    expect(cardArriving([withCard("https://x/a", false)], CARD)).toBe(true);
    expect(cardArriving([withCard()], CARD)).toBe(false);
    expect(cardArriving([withCard("https://x/a", false)], "AnotherCard")).toBe(false);
    expect(cardArriving(undefined, CARD)).toBe(false);
  });
});

describe("when a Card the server delivered stops being listed from the pack", () => {
  const base = { wallet: "Ana", owner: "Ben", loanPlayer: undefined, deliveredAgoMs: 5 * 60_000 };
  it("only when the chain says another wallet owns it, some time after the delivery", () => {
    expect(leftTheWallet(base)).toBe(true);
  });
  it("never because a read failed, lagged, or the Card sits in our custody for the Player's Loan", () => {
    expect(leftTheWallet({ ...base, owner: undefined })).toBe(false);
    expect(leftTheWallet({ ...base, owner: "Ana" })).toBe(false);
    expect(leftTheWallet({ ...base, owner: "CustodyAccount", loanPlayer: "Ana" })).toBe(false);
    // straight after the delivery a node that has not caught up still shows the machine as owner
    expect(leftTheWallet({ ...base, deliveredAgoMs: 20_000 })).toBe(false);
  });
});

describe("whether a Card the server delivered is listed from the pack while the chain is read", () => {
  const DAY = 86_400_000;
  const base = { wallet: "Ana", deliveredAt: NOW, openedAt: NOW + DAY };
  it("is not listed while the reads that say whose it is are out: it may have left days ago", () => {
    expect(deliveredCard({ ...base, read: "reading" })).toBe("reading");
  });
  it("is listed at once when it was delivered in the minute before the screen opened, however long the reads take", () => {
    expect(deliveredCard({ ...base, openedAt: NOW + 20_000, read: "reading" })).toBe("here");
    expect(deliveredCard({ ...base, openedAt: NOW - 5_000, read: "reading" })).toBe("here");
  });
  it("leaves the list once the chain says another wallet owns it", () => {
    const read = { owner: "Ben", loanPlayer: undefined, at: NOW + DAY };
    expect(deliveredCard({ ...base, read })).toBe("left");
  });
  it("is listed when the chain says it is the wallet's, in our custody for its Loan, or cannot be read", () => {
    expect(deliveredCard({ ...base, read: { owner: "Ana", loanPlayer: undefined, at: NOW + DAY } })).toBe(
      "here",
    );
    expect(deliveredCard({ ...base, read: { owner: "Custody", loanPlayer: "Ana", at: NOW + DAY } })).toBe(
      "here",
    );
    expect(deliveredCard({ ...base, read: "failed" })).toBe("here");
  });
});

describe("what the two reads of a delivered Card say", () => {
  const out = { data: undefined, isError: false, dataUpdatedAt: 0 };
  const record = { data: { owner: "Ben" }, isError: false, dataUpdatedAt: 7 };
  it("nothing until both have answered", () => {
    expect(deliveredRead(out, { data: undefined, isError: false })).toBe("reading");
    expect(deliveredRead(record, { data: undefined, isError: false })).toBe("reading");
    expect(deliveredRead(out, { data: null, isError: false })).toBe("reading");
  });
  it("the owner, the Loan's Player and when the record was read, once both have", () => {
    expect(deliveredRead(record, { data: null, isError: false })).toEqual({
      owner: "Ben",
      loanPlayer: undefined,
      at: 7,
    });
    expect(deliveredRead(record, { data: { player: "Ana" }, isError: false })).toMatchObject({
      loanPlayer: "Ana",
    });
  });
  it("a failure when either gave up, and still the answer when a later refresh failed over one", () => {
    expect(deliveredRead({ ...out, isError: true }, { data: null, isError: false })).toBe("failed");
    expect(deliveredRead(record, { data: undefined, isError: true })).toBe("failed");
    expect(deliveredRead({ ...record, isError: true }, { data: null, isError: true })).toMatchObject({
      owner: "Ben",
    });
  });
});

describe("when Sell and Borrow must wait (review round 2: 9 and N2)", () => {
  it("while the server has not answered, on any Card", () => {
    expect(moneyMustWait(undefined, CARD, false)).toBe(true);
  });
  it("while any delivery of this Card is not final, even if an older Purchase delivered the same Card", () => {
    expect(moneyMustWait([withCard(), withCard("https://x/a", false)], CARD, true)).toBe(true);
    expect(moneyMustWait([withCard(), withCard("https://x/a", false)], CARD, false)).toBe(true);
  });
  it("for a Card straight from the rip, until the server lists it as final", () => {
    expect(moneyMustWait([], CARD, true)).toBe(true);
    expect(moneyMustWait([withCard()], CARD, true)).toBe(false);
  });
  it("not for a Card the server knows nothing about, opened from Your Cards", () => {
    expect(moneyMustWait([], CARD, false)).toBe(false);
  });
  it("N2: for a rip whose Purchase is known, only that Purchase's own final delivery counts", () => {
    const older = { ...withCard(), id: "older" };
    expect(moneyMustWait([older], CARD, true, "newer")).toBe(true);
    expect(
      moneyMustWait([older, { ...withCard("https://x/a", false), id: "newer" }], CARD, true, "newer"),
    ).toBe(true);
    expect(moneyMustWait([older, { ...withCard(), id: "newer" }], CARD, true, "newer")).toBe(false);
  });
});
