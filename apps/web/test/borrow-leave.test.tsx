// @vitest-environment happy-dom
// Ticket 53 review: Back on a Borrow wait that is waiting for the wallet cancels the run at the gap between the wallet and
// the chain: a signature that comes back after Back is dropped, so neither the deposit nor the Draw is sent, and the old run
// cannot touch the next one's wait. There is no Back once a signature is back.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SPEC_LIMITS } from "../src/lib/borrow";
import type { Reveal } from "../src/lib/flow";
import { navigate, RoutedOwnedCard } from "./helpers/routed-owned-card";

const hoisted = vi.hoisted(() => ({
  signs: [] as ((bytes: Uint8Array) => void)[],
  /** What each run would have sent to the chain: the deposit, then the Draw. */
  sent: [] as string[],
  runs: 0,
  /** After the Draw, the run asks the wallet to sign the bet. */
  betStage: false,
  /** After the Draw, the run ends with the bet not placed, so the wait offers the bet again. */
  betFailed: false,
}));

/** A run shaped like the real one: it reports the wallet is asked, signs, and only then sends (deposit, then Draw). */
vi.mock("../src/lib/borrowRun", async (importActual) => ({
  ...(await importActual<typeof import("../src/lib/borrowRun")>()),
  runBorrow: vi.fn(
    async (input: {
      wallet: { signTransaction: (b: Uint8Array) => Promise<Uint8Array> };
      onProgress: (p: { step: "secure" | "borrow" | "place"; approving: boolean }) => void;
    }) => {
      hoisted.runs += 1;
      try {
        input.onProgress({ step: "secure", approving: true });
        await input.wallet.signTransaction(new Uint8Array([1]));
        hoisted.sent.push("deposit");
        input.onProgress({ step: "borrow", approving: true });
        await input.wallet.signTransaction(new Uint8Array([2]));
        hoisted.sent.push("draw");
        if (hoisted.betFailed) {
          return {
            ok: true,
            betFailed: "The bet was not placed.",
            retry: { loanNumber: 1n, pick: { amount: 5_000_000n }, title: "t" },
          };
        }
        if (hoisted.betStage) {
          input.onProgress({ step: "place", approving: true });
          await input.wallet.signTransaction(new Uint8Array([3]));
          hoisted.sent.push("bet");
        }
        return new Promise(() => {});
      } catch (e) {
        return { ok: false, deposited: false, message: e instanceof Error ? e.message : "stopped" };
      }
    },
  ),
}));
vi.mock("../src/lib/predictRun", async (importActual) => ({
  ...(await importActual<typeof import("../src/lib/predictRun")>()),
  runBet: vi.fn(
    async (input: {
      wallet: { signTransaction: (b: Uint8Array) => Promise<Uint8Array> };
      onProgress: (p: { step: "secure" | "borrow" | "place"; approving: boolean }) => void;
    }) => {
      try {
        input.onProgress({ step: "place", approving: true });
        await input.wallet.signTransaction(new Uint8Array([4]));
        hoisted.sent.push("bet");
        return new Promise(() => {});
      } catch (e) {
        return { ok: false, message: e instanceof Error ? e.message : "stopped" };
      }
    },
  ),
}));
vi.mock("../src/lib/loans", async (importActual) => ({
  ...(await importActual<typeof import("../src/lib/loans")>()),
  fetchLoanForCard: vi.fn(async () => ({ state: "drawn", loanNumber: 1n })),
}));
vi.mock("../src/lib/usePurchases", () => ({ usePurchases: () => ({ purchases: [] }) }));
vi.mock("../src/lib/chain", async (importActual) => ({
  ...(await importActual<typeof import("../src/lib/chain")>()),
  readLimits: vi.fn(async () => ({ limits: SPEC_LIMITS, source: "chain" })),
}));
vi.mock("../src/components/WalletContext", () => ({
  useWallet: () => ({
    wallet: {
      name: "Demo wallet",
      address: "11111111111111111111111111111111",
      signTransaction: (_b: Uint8Array) =>
        new Promise<Uint8Array>((resolve) => {
          hoisted.signs.push(resolve);
        }),
    },
    openConnect: vi.fn(),
  }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: (path: string) => navigate(path),
    replace: navigate,
  }),
}));
vi.mock("../src/components/CardImage", () => ({ CardImage: () => <div className="card-image" /> }));
vi.mock("../src/components/OwnedScreen", () => ({
  OwnedScreen: (p: { onBorrow?: () => void }) => (
    <button type="button" onClick={p.onBorrow}>
      Borrow and trade
    </button>
  ),
}));
vi.mock("../src/components/TradeTicket", () => ({
  TradeTicket: (p: { onBorrow: (c: unknown) => void }) => (
    <button
      type="button"
      className="ticket-long"
      onClick={() =>
        p.onBorrow({ principal: 10_000_000n, minDeadline: 0n, market: "SOL", side: "long", leverage: 3 })
      }
    >
      Long
    </button>
  ),
}));

const REVEAL: Reveal = {
  packType: "onepiece_25",
  buyback: 150_000_000n,
  buybackEndsAt: undefined,
  card: {
    address: "So11111111111111111111111111111111111111112",
    name: "Shanks",
    imageUrl: "",
    insuredValue: 150,
    rarity: "Common",
  },
};

let root: Root;
let host: HTMLDivElement;
let onChanged: ReturnType<typeof vi.fn<() => Promise<void>>>;
let onLoanOpen: ReturnType<typeof vi.fn<(then?: "repay" | "giveup") => void>>;
const flush = () => act(async () => {});
const text = () => document.body.textContent ?? "";
const waitButtons = () =>
  [...document.querySelectorAll(".card-wait button")].map((b) => b.textContent?.trim());
const press = async (label: string) => {
  const scope = document.querySelector(".card-wait") ?? document;
  const b = [...scope.querySelectorAll("button")].find((x) => x.textContent?.trim() === label);
  if (!b) throw new Error(`no ${label} button: ${text()}`);
  await act(async () => b.click());
};
const startBorrow = async () => {
  await press("Borrow and trade");
  await flush();
  await act(async () => (document.querySelector(".ticket-long") as HTMLButtonElement).click());
};

beforeEach(async () => {
  navigate("/");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ packs: [] })),
  );
  hoisted.signs.length = 0;
  hoisted.sent.length = 0;
  hoisted.runs = 0;
  hoisted.betStage = false;
  hoisted.betFailed = false;
  onChanged = vi.fn(async () => {});
  onLoanOpen = vi.fn();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <RoutedOwnedCard
        reveal={REVEAL}
        resume={false}
        borrowable
        onChanged={onChanged}
        onLoanOpen={onLoanOpen}
      />,
    ),
  );
  await flush();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Back on a Borrow wait that waits for the wallet", () => {
  it("a signature that comes back after Back sends neither the deposit nor the Draw", async () => {
    await startBorrow();
    await act(async () => vi.advanceTimersByTime(21_000));
    expect(waitButtons()).toEqual(["Back"]);
    await press("Back");
    expect(document.querySelector(".card-wait")).toBeNull();
    await act(async () => hoisted.signs[0](new Uint8Array([7])));
    expect(hoisted.sent).toEqual([]);
    expect(hoisted.signs).toHaveLength(1);
    expect(document.querySelector(".card-wait")).toBeNull();
  });

  it("the Draw's signature after Back is dropped too", async () => {
    await startBorrow();
    await act(async () => hoisted.signs[0](new Uint8Array([7])));
    expect(hoisted.sent).toEqual(["deposit"]);
    await act(async () => vi.advanceTimersByTime(21_000));
    await press("Back");
    await act(async () => hoisted.signs[1](new Uint8Array([7])));
    expect(hoisted.sent).toEqual(["deposit"]);
    // the deposit landed: the screen says the Card is in its Custody, with Continue and Return the Card
    expect(text()).toContain("Card deposited");
    const buttons = [...document.querySelectorAll("button")].map((b) => b.textContent?.trim());
    expect(buttons).toContain("Continue");
    expect(buttons).toContain("Return the Card");
    expect(document.querySelector(".ticket-long")).toBeNull();
    expect(onChanged).toHaveBeenCalled();
  });

  it("leaving before the Card is deposited lands nowhere new", async () => {
    await startBorrow();
    await act(async () => vi.advanceTimersByTime(21_000));
    await press("Back");
    expect(text()).not.toContain("Card deposited");
    expect(onLoanOpen).not.toHaveBeenCalled();
  });

  it("leaving during the bet's approval lands on the Loan, which has paid out", async () => {
    hoisted.betStage = true;
    await startBorrow();
    await act(async () => hoisted.signs[0](new Uint8Array([7])));
    await act(async () => hoisted.signs[1](new Uint8Array([7])));
    await act(async () => vi.advanceTimersByTime(21_000));
    await press("Back");
    await flush();
    await act(async () => hoisted.signs[2](new Uint8Array([7])));
    expect(hoisted.sent).toEqual(["deposit", "draw"]);
    expect(onLoanOpen).toHaveBeenCalledTimes(1);
    expect(document.querySelector(".card-wait")).toBeNull();
  });

  it("leaving the bet-again wait lands on the Loan too", async () => {
    hoisted.betFailed = true;
    await startBorrow();
    await act(async () => hoisted.signs[0](new Uint8Array([7])));
    await act(async () => hoisted.signs[1](new Uint8Array([7])));
    await flush();
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(onLoanOpen).not.toHaveBeenCalled();
    await press("Try the bet again");
    await flush();
    await act(async () => vi.advanceTimersByTime(21_000));
    await press("Back");
    await flush();
    await act(async () => hoisted.signs[2](new Uint8Array([7])));
    expect(hoisted.sent).toEqual(["deposit", "draw"]);
    expect(onLoanOpen).toHaveBeenCalledTimes(1);
    expect(document.querySelector(".card-wait")).toBeNull();
  });

  it("there is no Back once a signature is back and the send is on its way", async () => {
    await startBorrow();
    await act(async () => hoisted.signs[0](new Uint8Array([7])));
    await act(async () => hoisted.signs[1](new Uint8Array([7])));
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(waitButtons()).toEqual([]);
  });

  it("the old run cannot touch a new run's wait", async () => {
    await startBorrow();
    await act(async () => vi.advanceTimersByTime(21_000));
    await press("Back");
    await act(async () => (document.querySelector(".ticket-long") as HTMLButtonElement).click());
    expect(hoisted.runs).toBe(2);
    await act(async () => hoisted.signs[0](new Uint8Array([7])));
    expect(hoisted.sent).toEqual([]);
    expect(document.querySelector(".card-wait")).not.toBeNull();
    expect(text()).toContain("Securing your Card");
    expect(document.querySelector(".card-wait.failed")).toBeNull();
  });
});
