// @vitest-environment happy-dom
import { act, StrictMode, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RipAgainPanel } from "../src/components/RipAgainPanel";
import { type TradeSelection, TradeTicket } from "../src/components/TradeTicket";
import { SPEC_LIMITS } from "../src/lib/borrow";
import { capabilitiesRead, parseCapabilities } from "../src/lib/data/capabilities";
import type { Reveal } from "../src/lib/flow";
import type { Hidden } from "../src/lib/hidden";
import { CATEGORIES, type Pack } from "../src/lib/packs";
import type { TicketChoice } from "../src/lib/ticketChoice";
import { createRoot, type Root } from "./helpers/dataRoot";

const hidden = vi.hoisted(() => ({ now: [] as Hidden[] }));
vi.mock("../src/components/useHidden", () => ({ useHidden: () => hidden.now }));

const usdc = (dollars: number) => BigInt(Math.round(dollars * 1_000_000));
const pokemon = CATEGORIES.find((c) => c.id === "pokemon") ?? CATEGORIES[0];
const pack = (code: string, name: string, price: number): Pack => ({
  code,
  name,
  category: pokemon,
  price,
  buybackPct: 0.85,
  isPublic: true,
  tiers: [{ key: "common", odds: 1, from: 0, to: price, stock: 10 }],
});
const PACKS = [
  pack("pokemon_25", "Pokémon Meadow", 25),
  pack("pokemon_50", "Pokémon Storm Peak", 50),
  pack("eipokemon_100", "Pokémon Sea Arch", 100),
];
const ana: Reveal = {
  packType: "pokemon_25",
  buyback: usdc(38),
  buybackEndsAt: new Date(Date.now() + 2 * 86_400_000),
  card: {
    address: "So11111111111111111111111111111111111111112",
    name: "Glimmer Otter",
    imageUrl: "/x.webp",
    insuredValue: 45,
    rarity: "Common",
  },
};

let root: Root;
let host: HTMLDivElement;
const text = () => host.textContent ?? "";
const button = (label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === label);
const tile = (name: string) =>
  [...host.querySelectorAll<HTMLButtonElement>(".rip-pack")].find((b) =>
    b.querySelector(".rip-pack-name")?.textContent?.startsWith(name),
  );
const ripButton = () => host.querySelector<HTMLButtonElement>(".ticket-bar button");
function Ticket({
  walletUsdc,
  buyback,
  onBorrow,
}: {
  walletUsdc: bigint;
  buyback: bigint;
  onBorrow: (choice: TicketChoice) => void;
}) {
  const [selection, onSelect] = useState<TradeSelection>({ tab: "rip" });
  return (
    <TradeTicket
      reveal={{ ...ana, buyback }}
      limits={SPEC_LIMITS}
      busy={false}
      error={undefined}
      onBorrow={onBorrow}
      onBack={() => {}}
      selection={selection}
      onSelect={onSelect}
      ripFixture={{ packs: PACKS, walletUsdc }}
    />
  );
}
const show = async ({ walletUsdc, buyback = usdc(38) }: { walletUsdc: bigint; buyback?: bigint }) => {
  const onBorrow = vi.fn<(choice: TicketChoice) => void>();
  await act(async () =>
    root.render(<Ticket buyback={buyback} walletUsdc={walletUsdc} onBorrow={onBorrow} />),
  );
  return onBorrow;
};

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ borrowing: true })),
  );
  hidden.now = [];
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("Rip again on the Borrow sheet", () => {
  it("Ana's $38 Card rips the $25 pack it came from in full: borrow $25.00, fee $0.25, repay $25.25", async () => {
    const onBorrow = await show({ walletUsdc: usdc(40) });
    expect(button("Rip again")?.getAttribute("aria-pressed")).toBe("true");
    expect(text()).toContain("Fully covered");
    expect(text()).toContain("$15.80 from your wallet");
    expect(text()).toContain("Add $25.80 to your wallet");
    expect(text()).toMatch(/Borrow\$25\.00/);
    expect(text()).not.toContain("From your wallet");
    expect(text()).toMatch(/Fee\$0\.25/);
    expect(text()).toMatch(/Repay\$25\.25 by /);
    expect(text()).toContain("The most you can lose is this Card.");
    await act(async () => button("Rip again · $25")?.click());
    expect(onBorrow).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "pack",
        principal: usdc(25),
        // The Pack as the sheet showed it rides along: the purchase server holds it on no other terms.
        pack: {
          code: "pokemon_25",
          price: usdc(25),
          name: "Pokémon Meadow",
          offer: "pokemon_25|25|0.85|common:1:0:25",
        },
      }),
    );
  });

  it("picking the $50 pack borrows the Card's most, $34.20, with $15.80 from the wallet", async () => {
    const onBorrow = await show({ walletUsdc: usdc(40) });
    await act(async () => tile("Pokémon Storm Peak")?.click());
    expect(text()).toMatch(/Borrow\$34\.20/);
    expect(text()).toMatch(/From your wallet\$15\.80/);
    expect(text()).toContain("Your Card borrows up to 90% of its Buyback Price. Your wallet adds the rest.");
    await act(async () => button("Rip again · $50")?.click());
    expect(onBorrow).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "pack",
        principal: usdc(34.2),
        pack: expect.objectContaining({ price: usdc(50) }),
      }),
    );
  });

  it("a pack the wallet cannot top up cannot be picked", async () => {
    await show({ walletUsdc: usdc(40) });
    expect(tile("Pokémon Sea Arch")?.disabled).toBe(true);
  });

  it("a Card below the smallest Loan offers no pack and says why", async () => {
    const onBorrow = await show({ walletUsdc: 0n, buyback: usdc(0.5) });
    expect(text()).toMatch(/smallest/i);
    expect(ripButton()?.disabled).toBe(true);
    expect(onBorrow).not.toHaveBeenCalled();
  });

  it("where no kind of trade is offered, Rip again is the whole sheet, with no switch, and says trading is not offered", async () => {
    hidden.now = ["perps"];
    await show({ walletUsdc: usdc(40) });
    expect(text()).not.toMatch(/Perps|Predictions/);
    expect(text()).toContain("Borrowing to trade is not offered in your country.");
    expect(button("Rip again · $25")?.disabled).toBe(false);
  });

  it("restores a valid Perps amount after clearing it and visiting Rip again", async () => {
    await show({ walletUsdc: usdc(40) });
    const switchTo = async (label: string) => {
      await act(async () => button(label)?.click());
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 160));
      });
    };
    const amount = () => host.querySelector<HTMLInputElement>(".amount-input");
    await switchTo("Perps");
    const input = amount();
    if (!input) throw new Error("Missing Perps amount");
    const initial = input.value;
    expect(initial).not.toBe("");
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(input.getAttribute("aria-invalid")).toBe("true");
    await switchTo("Rip again");
    expect(amount()).toBeNull();
    await switchTo("Perps");
    expect(amount()?.value).toBe(initial);
    expect(amount()?.getAttribute("aria-invalid")).toBe("false");
  });

  it("sits beside Perps", async () => {
    await show({ walletUsdc: usdc(40) });
    const options = [...host.querySelectorAll('[aria-label="What to borrow for"] button')].map(
      (o) => o.textContent,
    );
    expect(options).toEqual(["Perps", "Rip again"]);
  });
});

describe("Rip again when the packs cannot be read", () => {
  it("says so and reads them again on Try again, instead of reading for good", async () => {
    const retry = vi.fn();
    await act(async () =>
      root.render(
        <RipAgainPanel
          buyback={usdc(38)}
          limits={SPEC_LIMITS}
          packs={undefined}
          packsUnread={retry}
          from={undefined}
          walletUsdc={usdc(40)}
          walletUnread={false}
          picked={undefined}
          onPick={() => {}}
          deadline={undefined}
          busy={false}
          cannotBorrow={undefined}
          noTrade={false}
          error={undefined}
          emailField={null}
          email={undefined}
          onRip={() => {}}
        />,
      ),
    );
    expect(text()).toContain("We could not read the packs.");
    expect(text()).not.toContain("Reading the packs");
    await act(async () => button("Try again")?.click());
    expect(retry).toHaveBeenCalledTimes(1);
  });
});

it("a bookmarked standalone Rip again cannot start a Loan before choosing a token", async () => {
  await act(async () =>
    root.render(
      <TradeTicket
        reveal={ana}
        limits={SPEC_LIMITS}
        busy={false}
        error={undefined}
        onBorrow={vi.fn()}
        onBack={() => {}}
        selection={{ tab: "rip", pack: "pokemon_25" }}
      />,
    ),
  );
  expect(host.querySelector('a[href="/"]')?.textContent).toContain("Find a token");
  expect(ripButton()).toBeNull();
});

it("an empty answer offers no Loan on the Borrow sheet", async () => {
  vi.stubGlobal("fetch", async () => Response.json({}));
  const onBorrow = await show({ walletUsdc: usdc(40) });
  expect(text()).toContain("Borrowing is not available right now.");
  expect(ripButton()?.disabled).toBe(true);
  await act(async () => ripButton()?.click());
  expect(onBorrow).not.toHaveBeenCalled();
});

it("an open ticket keeps its borrowing and email answer through a failed refresh and an explicit off", async () => {
  const read = capabilitiesRead();
  vi.stubGlobal("fetch", async () => Response.json({ borrowing: true, email: true }));
  await show({ walletUsdc: usdc(40) });
  const email = host.querySelector("#ticket-email");
  expect(email).toBeTruthy();
  expect(ripButton()?.disabled).toBe(false);
  vi.stubGlobal("fetch", async () => new Response(null, { status: 503 }));
  await act(async () => {
    await root.client.prefetchQuery({ ...read, staleTime: 0 });
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(host.querySelector("#ticket-email")).toBe(email);
  expect(ripButton()?.disabled).toBe(false);
  await act(async () => {
    root.client.setQueryData(read.queryKey, parseCapabilities({ borrowing: false, email: false }));
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(host.querySelector("#ticket-email")).toBe(email);
  expect(ripButton()?.disabled).toBe(false);
});

it("a new ticket asks once even with a ten-second-old yes and keeps the fresh refusal", async () => {
  const key = capabilitiesRead().queryKey;
  root.client.setQueryData(key, parseCapabilities({ borrowing: true, email: true }), {
    updatedAt: Date.now() - 10_000,
  });
  let reply!: () => void;
  const pending = new Promise<void>((resolve) => {
    reply = resolve;
  });
  const ask = vi.fn(async (_url: string) => {
    await pending;
    return Response.json({ borrowing: false, email: false });
  });
  vi.stubGlobal("fetch", ask);
  const render = () =>
    root.render(
      <StrictMode>
        <Ticket buyback={usdc(38)} walletUsdc={usdc(40)} onBorrow={vi.fn()} />
      </StrictMode>,
    );
  await act(async () => render());
  expect(ripButton()?.disabled).toBe(true);
  expect(host.querySelector("#ticket-email")).toBeNull();
  await act(async () => {
    reply();
  });
  expect(root.client.getQueryData(key)).toMatchObject({ borrowing: false, email: false });
  await act(async () => render());
  expect(host.querySelector("#ticket-email")).toBeNull();
  expect(ripButton()?.disabled).toBe(true);
  expect(ask.mock.calls.filter(([url]) => url === "/api/attest/capabilities")).toHaveLength(1);
});
