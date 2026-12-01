// @vitest-environment happy-dom
// Ticket 77 review: the split screen's Borrow & take presses the Card's seat ticket once, at the price it showed. The ticket
// shown again (Back after the wallet was declined) and a ticket whose fresh price differs wait for the Player's own press.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SPEC_LIMITS } from "../src/lib/borrow";

const hoisted = vi.hoisted(() => ({ price: "10470000" }));
vi.mock("../src/lib/packSplit/client", () => ({
  getSplit: vi.fn(),
  getSplitPrices: vi.fn(async () => [
    {
      id: "gen1",
      title: "Is it a Gen 1 Pokémon?",
      answers: [{ label: "Gen 1 Pokémon", price: hoisted.price, odds: 38 }],
    },
  ]),
}));

import { SeatTicket } from "../src/components/SeatTicket";

const reveal = {
  card: {
    address: "So11111111111111111111111111111111111111112",
    name: "Latios",
    imageUrl: "",
    insuredValue: 40,
  },
  buyback: 40_000_000n,
  buybackEndsAt: new Date(Date.now() + 3 * 86_400_000),
  packType: "pokemon_25",
} as never;
const seat = { machine: "pokemon_25", question: "gen1", answer: 0 } as const;

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  hoisted.price = "10470000";
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function show(pressedAt: bigint | undefined, onBorrow: () => void, onPressUsed = vi.fn()) {
  await act(async () => {
    root.render(
      <SeatTicket
        reveal={reveal}
        limits={SPEC_LIMITS}
        seat={seat}
        busy={false}
        error={undefined}
        onBorrow={onBorrow}
        onBack={() => {}}
        pressedAt={pressedAt}
        onPressUsed={onPressUsed}
      />,
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return onPressUsed;
}

describe("the seat ticket pressed from the split screen", () => {
  it("borrows once at the price shown, and hands the press back as used", async () => {
    const onBorrow = vi.fn();
    const used = await show(10_470_000n, onBorrow);
    expect(onBorrow).toHaveBeenCalledOnce();
    expect(onBorrow).toHaveBeenCalledWith(expect.objectContaining({ principal: 10_470_000n }));
    expect(used).toHaveBeenCalledOnce();
  });

  it("shown again without the press (it was used), waits for the Player", async () => {
    const onBorrow = vi.fn();
    await show(undefined, onBorrow);
    expect(onBorrow).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Borrow and take Gen 1 Pokémon");
  });

  it("at another price, waits for the Player and still uses up the press", async () => {
    hoisted.price = "10600000";
    const onBorrow = vi.fn();
    const used = await show(10_470_000n, onBorrow);
    expect(onBorrow).not.toHaveBeenCalled();
    expect(used).toHaveBeenCalledOnce();
  });
});
