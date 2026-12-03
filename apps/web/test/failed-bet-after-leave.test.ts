import { describe, expect, it, vi } from "vitest";
import { predict } from "../src/lib/followUps/predict";
import type { ChoiceOf } from "../src/lib/ticketChoice";
import { ANA, CARD, REVEAL } from "./helpers/borrow-ports";

const NOW = 1_800_000_000n;
const price = { yesPriceUsd: 500_000n, noPriceUsd: 500_000n };
const yes = { marketId: "RAIN", label: "Yes", closeTime: NOW + 3600n, ...price };
const rain = {
  eventId: "rain",
  title: "Will it rain?",
  kind: "crypto",
  closeTime: NOW + 3600n,
  fill: "keeper",
  minOrder: 5_000_000n,
  maxOrder: null,
};

const choice = (principal: bigint): ChoiceOf<"predict"> =>
  ({
    kind: "predict",
    principal,
    minDeadline: 0n,
    pick: { choice: { ...rain, options: [yes] }, option: yes, side: "yes", amount: 20_000_000n },
    title: "Will it rain?",
  }) as never;

/** The bet after the Draw landed, with `current()` saying whether the Player is still in this run. */
function afterTheDraw(input: { current: boolean; principal: bigint; market?: { open: boolean } }) {
  const save = vi.fn();
  const adapter = predict({
    save,
    now: () => NOW,
    getMarket: async () => ({
      open: input.market?.open ?? true,
      closeTime: NOW + 3600n,
      ...price,
      result: null,
    }),
  });
  const placed = adapter.after?.({
    choice: choice(input.principal),
    ref: { card: CARD as never, loanNumber: 1n },
    reveal: REVEAL,
    network: "devnet",
    wallet: { name: "Demo", address: ANA, signTransaction: async (b: Uint8Array) => b } as never,
    progress: () => {},
    confirm: async () => true,
    current: () => input.current,
  });
  return { save, placed };
}

describe("a bet that was not placed", () => {
  it("after the Player left: nothing is stored and nothing is offered again", async () => {
    const { save, placed } = afterTheDraw({ current: false, principal: 10_000_000n });
    const out = await placed;
    expect(out).toMatchObject({ ok: false, message: expect.stringMatching(/more than your loan paid out/) });
    expect(out).not.toHaveProperty("again");
    expect(save).not.toHaveBeenCalled();
  });

  it("otherwise: the failure is stored in the Player's words and the bet can be tried again", async () => {
    const { save, placed } = afterTheDraw({ current: true, principal: 10_000_000n });
    const message = "That is more than your loan paid out. Choose a smaller bet.";
    expect(await placed).toMatchObject({ ok: false, message, again: true });
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "failed", owner: ANA, loanNumber: 1n, message }),
    );
  });

  it("a bet that really fails after the Draw is still stored: the market closed", async () => {
    const { save, placed } = afterTheDraw({ current: true, principal: 20_000_000n, market: { open: false } });
    const out = await placed;
    expect(out).toMatchObject({ ok: false, message: expect.stringMatching(/closed/), again: true });
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "failed", message: (out as { message: string }).message }),
    );
  });
});
