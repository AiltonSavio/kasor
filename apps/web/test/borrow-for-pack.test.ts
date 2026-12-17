import { describe, expect, it, vi } from "vitest";
import { NOTHING_PAID, PackStillOpening } from "../src/lib/flow";
import { pack } from "../src/lib/followUps/pack";
import type { ChoiceOf } from "../src/lib/ticketChoice";

const ANA = "11111111111111111111111111111111";
const wallet = { name: "Demo", address: ANA, signTransaction: vi.fn() } as never;
const usdc = (dollars: number) => BigInt(Math.round(dollars * 1_000_000));
const REF = { card: "CardA", loanNumber: 3n };
const SECOND = {
  card: { address: "CardB", name: "Buggy PSA 9", imageUrl: undefined },
  buyback: usdc(14),
  buybackEndsAt: undefined,
  packType: "onepiece_25",
  paymentSignature: "PackSig",
  purchaseId: "p2",
};

/** Ana borrows $15 against her Card towards a $25 pack, and adds $10 from her wallet. */
const CHOICE: ChoiceOf<"pack"> = {
  kind: "pack",
  principal: usdc(15),
  minDeadline: 0n,
  pack: { code: "onepiece_25", price: usdc(25), name: "One Piece $25", offer: "as shown" },
};

function deps(over: Record<string, unknown> = {}) {
  return {
    rip: vi.fn(async () => SECOND),
    follow: vi.fn(async () => SECOND),
    usdc: vi.fn(async () => usdc(10)),
    pack: vi.fn(async () => ({ price: usdc(25), inStock: true, offer: "as shown" })),
    ...over,
  } as {
    rip: ReturnType<typeof vi.fn>;
    follow: ReturnType<typeof vi.fn>;
    usdc: ReturnType<typeof vi.fn>;
    pack: ReturnType<typeof vi.fn>;
  };
}

const afterDraw = (d: ReturnType<typeof deps>, carry?: { purchaseId?: string }) =>
  pack(d as never).after?.({
    choice: CHOICE,
    ref: REF,
    reveal: {} as never,
    network: "devnet",
    wallet,
    progress: () => {},
    current: () => true,
    carry,
  } as never);

const checkFirst = (d: ReturnType<typeof deps>) =>
  pack(d as never).check?.({
    choice: CHOICE,
    player: ANA,
    network: "devnet",
    config: {} as never,
  });

describe("ripping another pack with a Card's Loan", () => {
  it("rips the pack at its price once the Draw has landed, names the Loan that paid for it, and hands back the second Card", async () => {
    const d = deps();
    expect(await afterDraw(d)).toEqual({ ok: true, placed: { ripped: SECOND } });
    expect(d.rip).toHaveBeenCalledWith(
      wallet,
      { code: "onepiece_25", price: 25, offer: "as shown" },
      expect.any(Function),
      {
        fundedBy: REF,
        onPurchase: expect.any(Function),
      },
    );
  });

  it("before the Deposit, stops a wallet that cannot add the rest of the pack's price", async () => {
    expect(await checkFirst(deps())).toMatchObject({ ok: true });
    const out = await checkFirst(deps({ usdc: vi.fn(async () => usdc(4)) }));
    expect(out).toMatchObject({ ok: false });
    expect((out as { message: string }).message).toMatch(/\$6\.00 more/);
  });

  it("before the Deposit, reads the pack afresh and stops when its price moved or it sold out, so nothing is borrowed", async () => {
    const d = deps();
    expect(await checkFirst(d)).toMatchObject({ ok: true });
    expect(d.pack).toHaveBeenCalledWith("onepiece_25");
    const moved = await checkFirst(
      deps({ pack: vi.fn(async () => ({ price: usdc(30), inStock: true, offer: "as shown" })) }),
    );
    expect(moved).toMatchObject({
      ok: false,
      message: "This pack's price has changed. Nothing was borrowed.",
    });
    // Ana's sheet showed a 5% top tier; the pack now gives 1% at the same price: no Loan is opened for it.
    const other = await checkFirst(
      deps({ pack: vi.fn(async () => ({ price: usdc(25), inStock: true, offer: "other odds" })) }),
    );
    expect(other).toMatchObject({
      ok: false,
      message: "This pack's odds or contents have changed. Nothing was borrowed.",
    });
    const empty = await checkFirst(
      deps({ pack: vi.fn(async () => ({ price: usdc(25), inStock: false, offer: "as shown" })) }),
    );
    expect(empty).toMatchObject({
      ok: false,
      message: "This pack is sold out right now. Nothing was borrowed.",
    });
    const gone = await checkFirst(deps({ pack: vi.fn(async () => undefined) }));
    expect(gone).toMatchObject({
      ok: false,
      message: "This pack is no longer offered. Nothing was borrowed.",
    });
  });

  it("a payment whose answer was lost is followed on the next try, never paid twice", async () => {
    const d = deps({ rip: vi.fn(async () => Promise.reject(new PackStillOpening("p2", true))) });
    const out = await afterDraw(d);
    expect(out).toMatchObject({ ok: false, again: { purchaseId: "p2" } });
    expect(await afterDraw(d, { purchaseId: "p2" })).toEqual({ ok: true, placed: { ripped: SECOND } });
    expect(d.follow).toHaveBeenCalledWith("p2", expect.any(Function));
    expect(d.rip).toHaveBeenCalledOnce();
  });

  it("a pack that was not paid for is bought again on the next try, and the borrowed money is said to be in the wallet", async () => {
    const d = deps({ rip: vi.fn(async () => Promise.reject(new Error(NOTHING_PAID))) });
    const out = await afterDraw(d);
    expect(out).toMatchObject({ ok: false, again: {} });
    expect((out as { message: string }).message).toMatch(/borrowed is in your wallet/);
    d.rip.mockResolvedValueOnce(SECOND);
    expect(await afterDraw(d, {})).toEqual({ ok: true, placed: { ripped: SECOND } });
    expect(d.follow).not.toHaveBeenCalled();
  });

  it("a failure once the payment was sent, such as pricing the Card, follows the same purchase on the next try", async () => {
    const d = deps({
      rip: vi.fn(async (_w, _p, onStage: (s: string) => void, more: { onPurchase: (id: string) => void }) => {
        onStage("reserving");
        more.onPurchase("p2");
        onStage("confirming");
        throw new Error("No Buyback Price is available for this Card");
      }),
    });
    expect(await afterDraw(d)).toMatchObject({ ok: false, again: { purchaseId: "p2" } });
  });

  it("a pack refused before the wallet signed is bought afresh on the next try", async () => {
    const d = deps({
      rip: vi.fn(async (_w, _p, onStage: (s: string) => void, more: { onPurchase: (id: string) => void }) => {
        onStage("reserving");
        more.onPurchase("p2");
        onStage("paying");
        throw new Error("The wallet refused");
      }),
    });
    const out = await afterDraw(d);
    expect(out).toMatchObject({ ok: false, again: {} });
    expect(out).not.toHaveProperty("again.purchaseId");
  });
});
