// QA1 #3 on 2026-11-27 (main 9964251): after the Bot sold Don!! at the Deadline, the open screen gave the $28 sale and the
// $17.39 waiting in Collect but not the $10.61 that repaid the Loan; and the Sold row recorded from that screen had no
// explorer link for the sale, so its reopened receipt lost it.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ClosedLoan } from "../src/components/ClosedLoan";
import { saleRecordFromExit } from "../src/lib/history";

const SIG = "5UJFX1VSSLjxeSSTcEZdnuRgDY8S9BJa6eLRbFZ6oaZ8mMvMbTPA7G6m7M3f1s8S66D4he39WQa8SSGsvibdcV72";
const botSale = {
  kind: "settled",
  loanNumber: 3n,
  card: "C",
  player: "P",
  caller: "BOT",
  price: 28_000_000n,
  toPlayer: 17_395_000n,
  toClaim: true,
  signature: SIG,
} as const;
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const screen = (claimLeft?: bigint, exit: object = botSale) =>
  renderToStaticMarkup(
    <ClosedLoan
      card="c"
      name="Don!!"
      mine={false}
      hadTrade
      exit={exit as never}
      exitRead
      claimable={claimLeft ?? 0n}
      claimLeft={claimLeft}
      busy={false}
      onCollect={() => {}}
    />,
  );

describe("the Bot's sale states its whole split", () => {
  it("the sale price, the Loan repaid with its fee, and the share waiting in Collect", () => {
    const words = text(screen(17_395_000n));
    expect(words).toContain("Sold for $28");
    expect(words).toContain("Loan repaid −$10.61");
    expect(words).toContain("Waiting in Collect $17.39");
  });

  it("says it was collected once the Claim account is empty", () => {
    expect(text(screen(0n))).toContain("Collected $17.39");
  });

  it("links the sale's transaction", () => {
    expect(screen(17_395_000n)).toContain(`/tx/${SIG}`);
  });

  it("a give-up paid to the wallet reads as received", () => {
    const words = text(screen(undefined, { ...botSale, caller: "P", toClaim: false }));
    expect(words).toContain("Paid to you $17.39");
  });
});

describe("the sale found on chain is kept in Your Cards with its link", () => {
  const base = { card: "C", name: "Don!!", at: 1 };

  it("records the price, the share and the sale's transaction", () => {
    expect(saleRecordFromExit({ ...base, exit: botSale, existing: undefined })).toEqual({
      card: "C",
      name: "Don!!",
      refund: "17395000",
      price: "28000000",
      at: 1,
      signature: SIG,
    });
  });

  it("adds the link to a record kept without one", () => {
    const existing = { card: "C", name: "Don!!", refund: "17395000", price: "28000000", at: 0 };
    expect(saleRecordFromExit({ ...base, exit: botSale, existing })?.signature).toBe(SIG);
  });

  it("repairs a Give up recorded before its payout, only from the same confirmed sale", () => {
    const existing = { ...base, price: "28000000", signature: SIG };
    const exit = { ...botSale, toClaim: false };
    expect(saleRecordFromExit({ ...base, existing, exit })?.refund).toBe("17395000");
    expect(saleRecordFromExit({ ...base, existing, exit: { ...exit, signature: "other" } })).toBeUndefined();
  });

  it("leaves a record that has its link alone, and records nothing for an exit that was not a sale", () => {
    const existing = { card: "C", name: "Don!!", refund: "1", at: 0, signature: SIG };
    expect(saleRecordFromExit({ ...base, exit: botSale, existing })).toBeUndefined();
    expect(saleRecordFromExit({ ...base, exit: { kind: "reclaimed" }, existing: undefined })).toBeUndefined();
  });
});
