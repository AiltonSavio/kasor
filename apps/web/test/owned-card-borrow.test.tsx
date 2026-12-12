// @vitest-environment happy-dom
import { act, StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BorrowPortsContext } from "../src/components/useBorrowSession";
import { SPEC_LIMITS } from "../src/lib/borrow";
import { stashedReveal } from "../src/lib/cardData";
import { pack } from "../src/lib/followUps/pack";
import type { FollowUp } from "../src/lib/followUps/port";
import { isJustRipped, markJustRipped } from "../src/lib/justRipped";
import { ANA, fakePorts } from "./helpers/borrow-ports";
import { createRoot, type Root } from "./helpers/dataRoot";
import { currentAddress, navigate, RoutedOwnedCard } from "./helpers/routed-owned-card";

// The screen's own neighbours stand in; the Borrow itself runs on in-memory ports (test/helpers/borrow-ports.ts).
const hoisted = vi.hoisted(() => ({
  signs: [] as ((bytes: Uint8Array) => void)[],
  toldTabs: [] as string[],
}));
vi.mock("../src/lib/data/purchases", () => ({
  usePurchases: () => ({ purchases: [{ card: { address: REVEAL.card.address, final: true } }] }),
  askOtherTabsToReadPurchases: (wallet: string) => hoisted.toldTabs.push(wallet),
}));
vi.mock("../src/lib/chain", async (importActual) => ({
  ...(await importActual<typeof import("../src/lib/chain")>()),
  readLimits: vi.fn(async () => ({ limits: SPEC_LIMITS, source: "chain" })),
}));
const WALLET = {
  name: "Demo wallet",
  address: "11111111111111111111111111111111",
  signTransaction: (bytes: Uint8Array) =>
    new Promise<Uint8Array>((resolve) => hoisted.signs.push(() => resolve(bytes))),
};
vi.mock("../src/components/WalletContext", () => ({
  useWallet: () => ({ wallet: WALLET, openConnect: vi.fn() }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: (path: string) => navigate(path), replace: navigate }),
}));
vi.mock("../src/components/CardImage", () => ({ CardImage: () => <div className="card-image" /> }));
vi.mock("../src/components/TradeTicket", () => ({
  TradeTicket: (p: { onBorrow: (c: unknown) => void; busy?: boolean }) => (
    <>
      <button
        type="button"
        className="ticket-long"
        disabled={p.busy}
        onClick={() =>
          p.onBorrow({
            kind: "perps",
            principal: 10_000_000n,
            minDeadline: 0n,
            market: "SOL",
            side: "long",
            leverage: 3,
          })
        }
      >
        Long
      </button>
      <button
        type="button"
        onClick={() =>
          p.onBorrow({
            kind: "pm",
            principal: 10_000_000n,
            minDeadline: 0n,
            pm: { market: "test", side: "yes", minimum: 1, end: 0, title: "Test market" },
          })
        }
      >
        Place bet
      </button>
      <button
        type="button"
        onClick={() =>
          p.onBorrow({
            kind: "pack",
            principal: 25_000_000n,
            minDeadline: 0n,
            pack: { code: "onepiece_25", price: 25_000_000n, name: "One Piece $25" },
          })
        }
      >
        Rip again
      </button>
    </>
  ),
}));

const REVEAL = {
  packType: "onepiece_25",
  buyback: 150_000_000n,
  buybackEndsAt: new Date(1_800_000_000_000 + 3 * 86_400_000),
  card: {
    address: "So11111111111111111111111111111111111111112",
    name: "Shanks",
    imageUrl: "",
    insuredValue: 150,
    rarity: "Common",
  },
} as const;

/** A prediction-market bet with no network of its own: it rides in the Draw and, when asked, fails afterwards. */
const betWith = (after?: FollowUp<"pm">["after"]): FollowUp<"pm"> => ({
  rider: {
    ask: () => ({ swap: { market: "test", side: "yes", minOutput: "1" } }),
    expect: async () => ({ shown: {} }),
    record: { keep: async () => ({ ok: true }), resolve: async () => {} },
  },
  ...(after ? { after } : {}),
});

let f: ReturnType<typeof fakePorts>;
let root: Root;
let host: HTMLDivElement;
let onChanged: ReturnType<typeof vi.fn<() => Promise<void>>>;
let onLoanOpen: ReturnType<typeof vi.fn<(then?: "repay" | "giveup") => void>>;
let onWaiting: ReturnType<typeof vi.fn<(on: boolean) => void>>;
/** Lets the screen settle: the Borrow loads its steps on first use, which takes real time under the fake clock. */
const flush = async () => {
  for (let i = 0; i < 10; i++)
    await act(async () => {
      await vi.dynamicImportSettled();
    });
};
const text = () => document.body.textContent ?? "";
const waitButtons = () =>
  [...document.querySelectorAll(".card-wait button")].map((b) => b.textContent?.trim());
const press = async (label: string | RegExp) => {
  const scope = document.querySelector(".card-wait") ?? document;
  const b = [...scope.querySelectorAll("button")].find((x) =>
    typeof label === "string" ? x.textContent?.trim() === label : label.test(x.textContent ?? ""),
  );
  if (!b) throw new Error(`no ${label} button: ${text()}`);
  await act(async () => b.click());
  await flush();
};
/** Approves the wallet's next pending signature, once the Borrow's code has loaded and asked. */
const approve = async () => {
  await act(() =>
    vi.waitFor(() => {
      if (hoisted.signs.length === 0) throw new Error("the wallet was not asked");
    }),
  );
  const sign = hoisted.signs.shift();
  if (!sign) throw new Error("the wallet was not asked");
  await act(async () => sign(new Uint8Array([7])));
  await flush();
};
const show = async () => {
  await act(async () =>
    root.render(
      // Strict, as the app runs in development: an effect is mounted, cleaned up and mounted again.
      <StrictMode>
        <BorrowPortsContext.Provider value={f.ports}>
          <RoutedOwnedCard
            reveal={REVEAL as never}
            borrowable
            onChanged={onChanged}
            onLoanOpen={onLoanOpen}
            onWaiting={onWaiting}
          />
        </BorrowPortsContext.Provider>
      </StrictMode>,
    ),
  );
  await flush();
};
const startBorrow = async (button = "Long") => {
  await press(/^(BorrowUp to|Borrow against it)/);
  await press(button);
};

beforeEach(() => {
  navigate("/");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(1_800_000_000_000);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      Response.json(
        url === "/api/attest/capabilities"
          ? { borrowing: true }
          : url === "/api/packs"
            ? { packs: [] }
            : { facts: [] },
      ),
    ),
  );
  hoisted.signs.length = 0;
  hoisted.toldTabs.length = 0;
  f = fakePorts();
  onChanged = vi.fn(async () => {});
  onLoanOpen = vi.fn();
  onWaiting = vi.fn();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the ticket under the wait", () => {
  it("stays on the page while the wait covers it, so the footer never shows through, and takes no press", async () => {
    await show();
    await startBorrow();
    expect(document.querySelector(".card-wait")).not.toBeNull();
    const under = document.querySelector<HTMLButtonElement>(".ticket-long");
    expect(under).not.toBeNull();
    expect(under?.disabled).toBe(true);
    expect(under?.closest("[inert]")).not.toBeNull();
  });

  it("is gone with the wait once the Player leaves it", async () => {
    await show();
    await startBorrow();
    await approve();
    await act(async () => vi.advanceTimersByTime(21_000));
    await press("Back");
    expect(document.querySelector(".card-wait")).toBeNull();
    expect(document.querySelector(".ticket-long")).toBeNull();
  });
});

describe("Back on a Borrow wait that waits for the wallet", () => {
  it("a signature that comes back after Back sends neither the deposit nor the Draw", async () => {
    await show();
    await startBorrow();
    await act(async () => vi.advanceTimersByTime(21_000));
    expect(waitButtons()).toEqual(["Back"]);
    await press("Back");
    expect(document.querySelector(".card-wait")).toBeNull();
    await approve();
    expect(f.log).not.toContain("deposit");
    expect(hoisted.signs).toHaveLength(0);
    expect(document.querySelector(".card-wait")).toBeNull();
  });

  it("the Draw's signature after Back is dropped too, and the Card shows as deposited", async () => {
    await show();
    await startBorrow();
    await approve();
    expect(f.log).toContain("deposit");
    await act(async () => vi.advanceTimersByTime(21_000));
    await press("Back");
    await approve();
    expect(f.log).not.toContain("send draw: lands");
    expect(text()).toContain("Your Card is held");
    const buttons = [...document.querySelectorAll("button")].map((b) => b.textContent?.trim());
    expect(buttons).toContain("Borrow against it");
    expect(buttons).toContain("Take it back");
    expect(document.querySelector(".ticket-long")).toBeNull();
    expect(onChanged).toHaveBeenCalled();
  });

  it("leaving before the Card is deposited lands nowhere new", async () => {
    await show();
    await startBorrow();
    await act(async () => vi.advanceTimersByTime(21_000));
    await press("Back");
    expect(text()).not.toContain("Your Card is held");
    expect(onLoanOpen).not.toHaveBeenCalled();
  });

  it("leaving during the follow-up's approval lands on the Loan, which has paid out", async () => {
    f.adapters.pm = betWith(async ({ wallet, progress }) => {
      progress({ step: "place", approving: true });
      await wallet.signTransaction(new Uint8Array([3]));
      return { ok: true, placed: {} };
    });
    await show();
    await startBorrow("Place bet");
    await approve();
    await approve();
    expect(f.log).toContain("send draw: lands");
    await act(async () => vi.advanceTimersByTime(21_000));
    await press("Back");
    expect(onLoanOpen).toHaveBeenCalledTimes(1);
    expect(document.querySelector(".card-wait")).toBeNull();
  });

  it("there is no Back once a signature is back and the send is on its way", async () => {
    f.ports.chain.send = () => new Promise(() => {});
    await show();
    await startBorrow();
    await approve();
    await approve();
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(waitButtons()).toEqual([]);
  });

  it("the old run cannot touch a new run's wait", async () => {
    await show();
    await startBorrow();
    await act(async () => vi.advanceTimersByTime(21_000));
    await press("Back");
    await press("Long");
    await approve();
    expect(text()).not.toContain("Your Card is held");
    await approve();
    expect(document.querySelector(".card-wait")).not.toBeNull();
  });
});

it("keeps the allowance refusal on the Reveal when the Player goes back, with Keep and Sell available", async () => {
  markJustRipped(sessionStorage, REVEAL.card.address, ANA);
  const message =
    "Collector Crypt cannot buy this Card back through our route right now, so we cannot lend against it. Keep and Sell still work.";
  f.ports.attestor.preflight = async () => ({
    refused: true,
    reason: "buyback-allowance-too-low",
    message: "RAW",
  });
  await show();
  await startBorrow();
  expect(text()).toContain(message);
  await press("Back");
  const buttons = [...host.querySelectorAll("button")];
  expect(text()).toContain(message);
  expect(text()).not.toMatch(/Up to \$/);
  expect(buttons.find((b) => b.textContent?.startsWith("Borrow"))?.disabled).toBe(true);
  expect(buttons.find((b) => b.textContent === "Keep")?.disabled).toBe(false);
  expect(buttons.find((b) => b.textContent?.startsWith("Sell for"))?.disabled).toBe(false);
});

describe("a run that waits for a fresh price", () => {
  const keptQuote = () => {
    f.ports.custody.keptExpiry = () => Math.floor(f.clock.now() / 1000) + 100;
  };

  it("Back stops it: nothing is deposited when the wait would have ended", async () => {
    keptQuote();
    await show();
    await startBorrow();
    expect(text()).toContain("Getting a fresh price");
    await press("Back");
    expect(document.querySelector(".card-wait")).toBeNull();
    await act(async () => f.clock.advance(600_000));
    expect(hoisted.signs).toHaveLength(0);
  });

  it("leaving the screen stops it", async () => {
    keptQuote();
    await show();
    await startBorrow();
    act(() => root.unmount());
    await act(async () => f.clock.advance(600_000));
    expect(hoisted.signs).toHaveLength(0);
    root = createRoot(host);
  });

  it("a Card deposited before Back shows as held, with Borrow against it", async () => {
    f.ports.custody.quote = async () => ({
      price: "150000000",
      expiresAt: Math.floor(f.clock.now() / 1000) + 30,
      quoteId: "1",
      destinationOwner: "x",
      memo: "",
      ed25519Instruction: { programId: "x", data: "" },
    });
    await show();
    await startBorrow();
    await approve();
    expect(text()).toContain("Getting a fresh price");
    await press("Back");
    expect(text()).toContain("Your Card is held");
    expect(onChanged).toHaveBeenCalled();
  });
});

describe("a refusal for a spent price", () => {
  it("is tried again by itself once, from the Custody, then waits for Continue", async () => {
    f.refuse("quote-expired");
    f.refuse("quote-expired");
    await show();
    await startBorrow();
    await approve();
    expect(text()).toMatch(/A fresh one is ready in \d+ s/);
    await act(async () => f.clock.advance(700_000));
    await flush();
    expect(f.log.filter((l) => l === "attest")).toHaveLength(2);
    expect(f.log.filter((l) => l === "deposit")).toHaveLength(1);
    await act(async () => f.clock.advance(700_000));
    expect(f.log.filter((l) => l === "attest")).toHaveLength(2);
    expect(text()).not.toMatch(/ready in \d+ s/);
    await press("Continue");
    expect(f.log.filter((l) => l === "attest")).toHaveLength(3);
  });

  it("after a run from the Custody, Back lands on the Card's screen, where Borrow against it is", async () => {
    f = fakePorts({ loan: { state: "deposited", player: ANA, loanNumber: 7n } as never });
    f.refuse("collector-crypt-busy");
    await show();
    await startBorrow();
    expect(f.log).not.toContain("deposit");
    await press("Back");
    expect(document.querySelector(".ticket-long")).toBeNull();
    expect(text()).toContain("Your Card is held");
    expect([...document.querySelectorAll("button")].map((b) => b.textContent)).toContain("Borrow against it");
  });

  it("Continue pressed twice starts one run", async () => {
    f = fakePorts({ loan: { state: "deposited", player: ANA, loanNumber: 7n } as never });
    f.refuse("collector-crypt-busy");
    f.refuse("collector-crypt-busy");
    await show();
    await startBorrow();
    const cont = [...document.querySelectorAll(".card-wait button")].find(
      (b) => b.textContent === "Continue",
    );
    await act(async () => {
      (cont as HTMLButtonElement).click();
      (cont as HTMLButtonElement).click();
    });
    await flush();
    expect(f.log.filter((l) => l === "attest")).toHaveLength(2);
  });
});

describe("the borrow result", () => {
  const dialogStatus = () => document.querySelector('[role="dialog"] [role="status"]');
  const placed = async () => ({ ok: true as const, placed: {} });
  const failed = async () => ({ ok: false as const, message: "Order expired" });

  it.each([
    ["Long", undefined, "Trade open", "See your Card", undefined],
    ["Place bet", placed, "Bet placed", "See your Card", undefined],
    ["Place bet", failed, "The bet was not placed", "Repay ($10.10)", "repay"],
    ["Place bet", failed, "The bet was not placed", "Sell Card to repay", "giveup"],
    ["Place bet", failed, "The bet was not placed", "Not now", undefined],
  ] as const)(
    "after %s, announces %s once and waits for %s",
    async (button, after, result, action, destination) => {
      f.adapters.perps = {
        after: async () => ({ ok: true, placed: { trade: { market: "SOL" } as never } }),
      };
      f.adapters.pm = betWith(after);
      let attest: () => void = () => {};
      const answer = new Promise<void>((resolve) => {
        attest = resolve;
      });
      const real = f.ports.attestor.attest;
      f.ports.attestor.attest = async (ask) => {
        await answer;
        return real(ask);
      };
      await show();
      await startBorrow(button);
      await approve();
      const status = dialogStatus();
      if (!status) throw new Error("Missing borrow status");
      const announcements: (string | null)[] = [];
      const observer = new MutationObserver(() => announcements.push(status.textContent));
      observer.observe(status, { childList: true, characterData: true, subtree: true });
      attest();
      await flush();
      await approve();
      await act(async () => vi.advanceTimersByTime(60_000));
      observer.disconnect();

      expect(dialogStatus()).toBe(status);
      expect(announcements).toEqual([result]);
      expect(onWaiting).toHaveBeenLastCalledWith(true);
      expect(currentAddress()).toBe(`/cards/${REVEAL.card.address}`);
      expect(onLoanOpen).not.toHaveBeenCalled();

      await press(action);
      await act(async () => vi.advanceTimersByTime(60_000));
      expect(onLoanOpen.mock.calls).toEqual([[destination]]);
      expect(currentAddress()).toBe(`/cards/${REVEAL.card.address}`);
    },
  );
});

describe("a borrow and bet whose answer was lost", () => {
  it("is not called a failure, and Back reads the Card again without offering it as deposited", async () => {
    f.adapters.pm = betWith();
    f.sendWill("lost");
    await show();
    await startBorrow("Place bet");
    await approve();
    await approve();
    expect(text()).toContain("We could not confirm your borrow and bet");
    expect(text()).not.toMatch(/was not placed|was not opened/);
    onChanged.mockClear();
    await press("Back");
    expect(onChanged).toHaveBeenCalled();
    expect(text()).toContain("Checking your borrow and bet with Solana");
    expect(text()).not.toMatch(/owe nothing|Take it back|Your Card is held/i);
  });
});

describe("terms that moved after the Deposit", () => {
  it("Continue opens the ticket on terms read again", async () => {
    const { readLimits } = await import("../src/lib/chain");
    f = fakePorts({ loan: { state: "deposited", player: ANA, loanNumber: 7n } as never });
    f.refuse("deadline-below-min");
    await show();
    await startBorrow();
    const reads = vi.mocked(readLimits).mock.calls.length;
    await press("Continue");
    await flush();
    expect(vi.mocked(readLimits).mock.calls.length).toBe(reads + 1);
    expect(currentAddress()).toMatch(/\/trade/);
    expect(document.querySelector(".ticket-long")).not.toBeNull();
  });
});

describe("a bet whose order fills at once", () => {
  it("does not say it is waiting for the order to fill", async () => {
    // A round market's bet fills when it is placed: well after the screen opened.
    f.adapters.pm = betWith(async () => ({
      ok: true,
      placed: {
        bet: {
          kind: "stand-in",
          label: "Up",
          bet: { contractsMicro: 1_000_000n, fillsAt: BigInt(Math.floor(Date.now() / 1000)) },
        } as never,
      },
    }));
    await show();
    vi.setSystemTime(Date.now() + 60_000);
    await startBorrow("Place bet");
    await approve();
    await approve();
    expect(text()).toContain("Bet placed");
    expect(text()).not.toContain("Waiting for the order to fill");
  });
});

describe("Rip again from the Borrow screen", () => {
  it("lands on the second Card once its pack is ripped, as any rip does: its reveal kept and the Card marked just ripped", async () => {
    const second = {
      card: { address: "Vote111111111111111111111111111111111111111", name: "Buggy PSA 9", imageUrl: "" },
      buyback: 14_000_000n,
      buybackEndsAt: undefined,
      packType: "onepiece_25",
      paymentSignature: "PackSig",
      purchaseId: "p2",
    };
    f.adapters.pack = pack({
      usdc: async () => 0n,
      pack: async () => ({ price: 25_000_000n, inStock: true }),
      rip: async () => second as never,
    });
    await show();
    await startBorrow("Rip again");
    await approve();
    await approve();
    await act(() => vi.waitFor(() => expect(currentAddress()).toBe(`/cards/${second.card.address}`)));
    expect(isJustRipped(sessionStorage, second.card.address, WALLET.address)).toBe(true);
    expect(hoisted.toldTabs).toEqual([WALLET.address]);
    expect(stashedReveal(second.card.address)).toMatchObject({
      buyback: 14_000_000n,
      card: { name: "Buggy PSA 9" },
    });
  });
});
