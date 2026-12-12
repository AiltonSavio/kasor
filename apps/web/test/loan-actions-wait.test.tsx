// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, type Root } from "./helpers/dataRoot";

const REAL_SIGNATURE =
  "5ysNjYkz8CChxyYxt92xwHeU5sUWWoThEbs2V2J6AmQiG8vbvaqKDnE2gF6GrmeKJSFHGAq19F3g1f3ZY5BGNKem";
const PLAYER = "11111111111111111111111111111111";
const CARD = "So11111111111111111111111111111111111111112";
const hoisted = vi.hoisted(() => ({
  reclaims: [] as { resolve: (s: string) => void; reject: (e: unknown) => void }[],
  settles: [] as { resolve: (v: unknown) => void; reject: (e: unknown) => void }[],
  collects: [] as { resolve: (s: string) => void; reject: (e: unknown) => void }[],
  collectCalls: 0,
  exits: [] as { resolve: (v: unknown) => void }[],
  signFirst: false,
  signs: [] as ((bytes: Uint8Array) => void)[],
  submitted: [] as Uint8Array[],
  saleOffer: undefined as unknown as typeof import("../src/lib/sale").saleOffer,
}));
const pending = <T,>(into: { resolve: (v: T) => void; reject: (e: unknown) => void }[]) =>
  new Promise<T>((resolve, reject) => into.push({ resolve, reject }));

type Signer = { signTransaction: (b: Uint8Array) => Promise<Uint8Array> };
const signThen = async (wallet: Signer) => {
  if (hoisted.signFirst) hoisted.submitted.push(await wallet.signTransaction(new Uint8Array([1])));
};
vi.mock("../src/lib/exits", () => ({
  warmExit: vi.fn(async () => undefined),
  reclaimWithDebt: vi.fn(async (wallet: Signer) => {
    await signThen(wallet);
    return pending(hoisted.reclaims);
  }),
  playerSettle: vi.fn(async (wallet: Signer) => {
    await signThen(wallet);
    return pending(hoisted.settles);
  }),
}));
vi.mock("../src/lib/exit", async (importActual) => ({
  ...(await importActual<typeof import("../src/lib/exit")>()),
  fetchExitOf: vi.fn(() => new Promise((resolve) => hoisted.exits.push({ resolve }))),
}));
vi.mock("../src/lib/claim", async (importActual) => ({
  ...(await importActual<typeof import("../src/lib/claim")>()),
  collectClaim: vi.fn(async (wallet: Signer) => {
    hoisted.collectCalls += 1;
    await signThen(wallet);
    return pending(hoisted.collects);
  }),
}));
vi.mock("../src/lib/claimRead", async (importActual) => ({
  ...(await importActual<typeof import("../src/lib/claimRead")>()),
  readWalletPayout: vi.fn(async () => 4_900_000n),
}));
vi.mock("../src/lib/sale", async (importActual) => ({
  ...(await importActual<typeof import("../src/lib/sale")>()),
  prepareSale: vi.fn(async (loan: { principal: bigint; fee: bigint }) =>
    hoisted.saleOffer(loan, {
      price: "20000000",
      memo: "m",
      expiresAt: Math.floor(Date.now() / 1000) + 600,
    } as never),
  ),
}));
vi.mock("../src/components/WalletContext", () => ({
  useWallet: () => ({
    wallet: {
      name: "Demo wallet",
      address: PLAYER,
      signTransaction: (_b: Uint8Array) =>
        new Promise<Uint8Array>((resolve) => {
          hoisted.signs.push(resolve);
        }),
    },
    openConnect: vi.fn(),
  }),
}));
vi.mock("../src/components/CardImage", () => ({ CardImage: () => <div className="card-image" /> }));
vi.mock("../src/components/CardData", () => ({ CardData: () => null }));
vi.mock("../src/components/ClosedLoan", () => ({
  ClosedLoan: (p: { onCollect: () => void; screen: { collected?: { amount: bigint } } }) => (
    <div>
      <button type="button" className="collect" onClick={p.onCollect}>
        Collect
      </button>
      {p.screen.collected ? <p>collected {String(p.screen.collected.amount)}</p> : null}
    </div>
  ),
}));
vi.mock("../src/components/SoldView", () => ({ SoldView: () => <p>Card sold receipt</p> }));
vi.mock("../src/components/Receipt", async (importActual) => ({
  ...(await importActual<typeof import("../src/components/Receipt")>()),
  ClosedReceipt: (p: { title: string }) => <p>{p.title} receipt</p>,
}));

hoisted.saleOffer = (await vi.importActual<typeof import("../src/lib/sale")>("../src/lib/sale")).saleOffer;
const { soldRecord } = await import("../src/lib/history");
const { loadReceipt } = await import("../src/lib/receipts");
const { LoanView } = await import("../src/components/LoanView");
const { warmExit } = await import("../src/lib/exits");
const { KEEP_EXIT_READS_MS } = await import("../src/lib/exitReads");
const { LoanPortsProvider } = await import("../src/components/useOpenLoan");
const { fixturePorts } = await import("../src/lib/loanModel/fixtures");
const { systemClock } = await import("../src/lib/loanModel");

const DRAWN = {
  address: "L",
  state: "drawn",
  standard: "core",
  card: CARD,
  player: PLAYER,
  loanNumber: 1n,
  principal: 10_000_000n,
  fee: 100_000n,
  floor: 15_000_000n,
  windowEnd: 9_999_999_999n,
  deadline: 9_999_999_999n,
  depositedAt: 1n,
  drawnAt: 2n,
  recoveryAt: 9_999_999_999n,
};

let root: Root;
let host: HTMLDivElement;
const text = () => document.body.textContent ?? "";
const dots = () =>
  [...document.querySelectorAll(".wait-dot")].map((d) => d.className.replace("wait-dot ", ""));
const flush = () => act(async () => {});
/** Presses Collect, which loads its sending code on the press, and waits for the Collect to start. */
const pressCollect = async () => {
  const before = hoisted.collectCalls;
  await act(async () => (document.querySelector(".collect") as HTMLButtonElement).click());
  await act(() => vi.waitFor(() => expect(hoisted.collectCalls).toBeGreaterThan(before)));
};
const press = async (label: string) => {
  const scope = document.querySelector(".card-wait") ?? document;
  const b = [...scope.querySelectorAll("button")].find((x) => x.textContent?.trim() === label);
  if (!b) throw new Error(`no ${label} button: ${text()}`);
  await act(async () => b.click());
};
const saleButton = async () => {
  const find = () =>
    [...document.querySelectorAll("button")].find((b) => /^Sell and receive/.test(b.textContent ?? ""));
  for (let i = 0; i < 50 && !find(); i++) await flush();
  const b = find();
  if (!b) throw new Error(`no sale button: ${text()}`);
  return b;
};
const SHANKS = {
  standard: "core",
  borrowable: true,
  address: CARD,
  name: "Shanks",
  imageUrl: "",
  owner: PLAYER,
} as const;
let ports: ReturnType<typeof fixturePorts>;
const show = async (loan: typeof DRAWN | null) => {
  ports = fixturePorts({
    clock: systemClock,
    loan: loan as never,
    info: SHANKS,
    claim: 5_000_000n,
    usdc: 1_000_000_000n,
  });
  await act(async () =>
    root.render(
      <LoanPortsProvider value={ports}>
        <LoanView card={CARD} />
      </LoanPortsProvider>,
    ),
  );
  await flush();
  await flush();
};

// The wait screen is loaded when a wait first shows; loading it once here keeps that out of each test's timing.
beforeAll(() => import("../src/components/CardWait"));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  for (const k of ["reclaims", "settles", "collects", "exits", "signs", "submitted"] as const)
    hoisted[k].length = 0;
  hoisted.signFirst = false;
  localStorage.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  window.scrollTo = () => undefined;
});
let mounted = true;
afterEach(() => {
  if (mounted) act(() => root.unmount());
  mounted = true;
  host.remove();
  document.body.innerHTML = "";
  vi.useRealTimers();
});

describe("the reads an Exit needs", () => {
  it("are read ahead when the Loan's screen opens, and again before they go stale", async () => {
    vi.mocked(warmExit).mockClear();
    await show(DRAWN);
    expect(vi.mocked(warmExit).mock.calls).toEqual([[CARD, "core"]]);
    await act(async () => vi.advanceTimersByTime(KEEP_EXIT_READS_MS));
    expect(vi.mocked(warmExit)).toHaveBeenCalledTimes(2);
  });

  it("are not read for someone who is not the Loan's Player", async () => {
    vi.mocked(warmExit).mockClear();
    await show({ ...DRAWN, player: "So11111111111111111111111111111111111111112" });
    expect(warmExit).not.toHaveBeenCalled();
  });

  it("are not read for a Loan of a standard this app cannot handle", async () => {
    vi.mocked(warmExit).mockClear();
    await show({ ...DRAWN, standard: "unsupported" });
    expect(warmExit).not.toHaveBeenCalled();
  });
});

describe("Repay on the wait", () => {
  it("Repaying $X, ticked only when the transaction is confirmed, then Card returned", async () => {
    await show(DRAWN);
    await press("Repay ($10.10)");
    expect(text()).toContain("Repaying $10.10");
    expect(dots()).toEqual(["now", "todo"]);
    await act(async () => vi.advanceTimersByTime(30_000));
    expect(dots()).toEqual(["now", "todo"]);
    await act(async () => hoisted.reclaims[0].resolve("sig"));
    expect(dots()).toEqual(["done", "done"]);
    expect(text()).toContain("Card returned");
    await press("See your receipt");
    expect(text()).toContain("Card returned receipt");
  });

  it("keeps the receipt on offer for five seconds, then moves on by itself", async () => {
    await show(DRAWN);
    await press("Repay ($10.10)");
    await act(async () => hoisted.reclaims[0].resolve("sig"));
    await act(async () => vi.advanceTimersByTime(4_900));
    expect(text()).toContain("See your receipt");
    await act(async () => vi.advanceTimersByTime(200));
    expect(text()).not.toContain("See your receipt");
  });

  it("a double tap sends once", async () => {
    await show(DRAWN);
    await act(async () => {
      for (const b of [...document.querySelectorAll("button")].filter(
        (x) => x.textContent?.trim() === "Repay ($10.10)",
      )) {
        b.click();
        b.click();
      }
    });
    expect(hoisted.reclaims).toHaveLength(1);
  });

  it("a failed Repay stays on the wait with Try again", async () => {
    await show(DRAWN);
    await press("Repay ($10.10)");
    await act(async () => hoisted.reclaims[0].reject(new Error("You declined in your wallet.")));
    expect(text()).toContain("The Loan was not repaid");
    expect(text()).toContain("You declined in your wallet.");
    expect(dots()).toEqual(["failed", "todo"]);
    await press("Try again");
    expect(hoisted.reclaims).toHaveLength(2);
  });
});

describe("Give up (Sell Card to repay) on the wait", () => {
  it("still shows the price and the Loan repaid before the sale, and sells nothing until the last button", async () => {
    await show(DRAWN);
    await press("Sell Card to repay");
    await saleButton();
    expect(text()).toContain("Sale price");
    expect(text()).toContain("Loan repayment");
    expect(text()).toContain("You receive");
    expect(hoisted.settles).toHaveLength(0);
    expect(document.querySelector(".card-wait")).toBeNull();
  });

  it("Selling your Card, Loan repaid, Paid to your wallet: each ticked when read from the chain", async () => {
    await show(DRAWN);
    await press("Sell Card to repay");
    await flush();
    const last = await saleButton();
    await act(async () => last.click());
    expect(text()).toContain("Selling your Card");
    expect(dots()).toEqual(["now", "todo", "todo"]);
    await act(async () => hoisted.settles[0].resolve({ signature: "sig", price: 20_000_000n }));
    expect(text()).toContain("Confirming your payout");
    expect(dots()).toEqual(["done", "now", "todo"]);
    await act(async () =>
      hoisted.exits[0].resolve({ kind: "settled", price: 20_000_000n, toPlayer: 9_900_000n }),
    );
    expect(dots()).toEqual(["done", "done", "done"]);
    expect(text()).toContain("Paid $9.90 to your wallet");
  });

  it("retries the payout read after the confirmed sale without quoting an unverified amount or sending again", async () => {
    await show(DRAWN);
    await press("Sell Card to repay");
    const button = await saleButton();
    await act(async () => button.click());
    await act(async () => hoisted.settles[0].resolve({ signature: REAL_SIGNATURE }));
    await act(async () => hoisted.exits[0].resolve(undefined));
    expect(soldRecord(ports.store, PLAYER, CARD)).toMatchObject({
      signature: REAL_SIGNATURE,
      price: "20000000",
    });
    expect(soldRecord(ports.store, PLAYER, CARD)?.refund).toBeUndefined();
    expect(text()).toContain("Transaction confirmed");
    expect(text()).not.toContain("Paid $9.90");
    await press("Try again");
    await act(async () =>
      hoisted.exits[1].resolve({ kind: "settled", price: 20_000_000n, toPlayer: 9_950_000n }),
    );
    expect(text()).toContain("Paid $9.95 to your wallet");
    expect(hoisted.settles).toHaveLength(1);
  });

  it("the sale's question steps aside while the wait is up (a modal dialog would cover it), and comes back on Back after a failure", async () => {
    await show(DRAWN);
    await press("Sell Card to repay");
    const last = await saleButton();
    expect(document.querySelector("dialog[open]")).not.toBeNull();
    await act(async () => last.click());
    expect(document.querySelector(".card-wait")).not.toBeNull();
    expect(document.querySelector("dialog[open]")).toBeNull();
    await act(async () => hoisted.settles[0].reject(new Error("You declined in your wallet.")));
    await press("Back");
    expect(document.querySelector(".card-wait")).toBeNull();
    expect(document.querySelector("dialog[open]")).not.toBeNull();
    expect(text()).toContain("Sell and receive");
  });

  it("a double tap on the last button sells once; a failure stays with Try again", async () => {
    await show(DRAWN);
    await press("Sell Card to repay");
    await flush();
    const last = await saleButton();
    await act(async () => {
      last.click();
      last.click();
    });
    expect(hoisted.settles).toHaveLength(1);
    await act(async () => hoisted.settles[0].reject(new Error("You declined in your wallet.")));
    expect(text()).toContain("Your Card was not sold");
    expect(dots()).toEqual(["failed", "todo", "todo"]);
    await press("Try again");
    expect(hoisted.settles).toHaveLength(2);
  });
});

describe("Collect on the wait", () => {
  it("Collecting $X, then Paid with the amount the chain says moved", async () => {
    await show(null);
    await pressCollect();
    expect(text()).toContain("Collecting $5");
    expect(dots()).toEqual(["now", "todo"]);
    await act(async () => hoisted.collects[0].resolve("sig"));
    expect(dots()).toEqual(["done", "done"]);
    expect(text()).toContain("Paid $4.90 to your wallet");
  });

  it("reads the confirmed Collect again when its transaction data is unavailable", async () => {
    const { readWalletPayout } = await import("../src/lib/claimRead");
    vi.mocked(readWalletPayout).mockResolvedValueOnce(undefined);
    await show(null);
    await press("Collect");
    await act(async () => hoisted.collects[0].resolve(REAL_SIGNATURE));
    expect(loadReceipt(PLAYER, "collect")?.signature).toBe(REAL_SIGNATURE);
    expect(text()).toContain("Transaction confirmed");
    expect(text()).not.toContain("Paid $5");
    await press("Try again");
    expect(text()).toContain("Paid $4.90 to your wallet");
    expect(hoisted.collects).toHaveLength(1);
  });

  it("a double tap sends once and a failure stays with Try again", async () => {
    await show(null);
    await act(async () => {
      const b = document.querySelector(".collect") as HTMLButtonElement;
      b.click();
      b.click();
    });
    expect(hoisted.collects).toHaveLength(1);
    await act(async () => hoisted.collects[0].reject(new Error("The network is busy.")));
    expect(text()).toContain("Your share was not collected");
    await press("Try again");
    expect(hoisted.collects).toHaveLength(2);
  });
});

it("Collect from Your Cards shows the same steps for the whole wallet and ends on its payout receipt", async () => {
  const { WalletCollect } = await import("../src/components/WalletCollect");
  const wallet = { name: "Demo wallet", address: PLAYER as never, signTransaction: vi.fn() };
  const refresh = vi.fn();
  const render = (balance: bigint) =>
    root.render(<WalletCollect wallet={wallet} balance={balance} refresh={refresh} />);
  await act(async () => render(5_000_000n));
  await press("Collect");
  expect(dots()).toEqual(["now", "todo"]);
  await act(async () => hoisted.collects[0].resolve(REAL_SIGNATURE));
  expect(text()).toContain("Paid $4.90 to your wallet");
  await press("See your receipt");
  expect(refresh).toHaveBeenCalledOnce();
  await act(async () => render(0n));
  expect(text()).toContain("Collected $4.90");
  expect(document.querySelector(`a[href*="${REAL_SIGNATURE}"]`)).not.toBeNull();
});

it("leaving an unread wallet Collect shows its signature and disables another Collect while refreshing", async () => {
  const { WalletCollect } = await import("../src/components/WalletCollect");
  const { readWalletPayout } = await import("../src/lib/claimRead");
  vi.mocked(readWalletPayout).mockResolvedValueOnce(undefined);
  const wallet = { name: "Demo wallet", address: PLAYER as never, signTransaction: vi.fn() };
  const refresh = vi.fn(() => new Promise<void>(() => {}));
  await act(async () =>
    root.render(<WalletCollect wallet={wallet} balance={5_000_000n} refresh={refresh} />),
  );
  await act(async () => {
    const button = [...document.querySelectorAll("button")].find((b) => b.textContent === "Collect");
    button?.click();
    button?.click();
  });
  expect(hoisted.collects).toHaveLength(1);
  await act(async () => hoisted.collects[0].resolve(REAL_SIGNATURE));
  await press("Back to Your Cards");
  expect(refresh).toHaveBeenCalledOnce();
  expect(
    [...document.querySelectorAll("button")].some((b) => b.textContent === "Collect" && !b.disabled),
  ).toBe(false);
  expect(document.querySelector(`a[href*="${REAL_SIGNATURE}"]`)).not.toBeNull();
  expect(text()).not.toContain("Collected $5");
});

describe("the records are written when the chain confirms, not when the receipt takes over", () => {
  it("Give up: leaving the screen after the sale keeps the sold record", async () => {
    localStorage.clear();
    await show(DRAWN);
    await press("Sell Card to repay");
    const last = await saleButton();
    await act(async () => last.click());
    await act(async () => hoisted.settles[0].resolve({ signature: REAL_SIGNATURE, price: 20_000_000n }));
    await act(async () =>
      hoisted.exits[0].resolve({ kind: "settled", price: 20_000_000n, toPlayer: 9_900_000n }),
    );
    act(() => root.unmount());
    mounted = false;
    expect(soldRecord(ports.store, PLAYER, CARD)).toMatchObject({ signature: REAL_SIGNATURE });
  });

  it("Collect: leaving the screen after the payout keeps its receipt", async () => {
    localStorage.clear();
    await show(null);
    await pressCollect();
    await act(async () => hoisted.collects[0].resolve(REAL_SIGNATURE));
    act(() => root.unmount());
    mounted = false;
    expect(loadReceipt(PLAYER, "collect")?.signature).toBe(REAL_SIGNATURE);
  });
});

const stuck = () => act(async () => vi.advanceTimersByTime(21_000));
const sign = (i: number) => act(async () => hoisted.signs[i](new Uint8Array([7])));
const sendGivenUp = async () => {
  await press("Sell Card to repay");
  const last = await saleButton();
  await act(async () => last.click());
};

describe("Back while the wallet never answers cancels the run at the gap between wallet and chain", () => {
  it("Repay: a sign that returns after Back sends nothing", async () => {
    hoisted.signFirst = true;
    await show(DRAWN);
    await press("Repay ($10.10)");
    await stuck();
    await press("Back");
    await sign(0);
    expect(hoisted.submitted).toHaveLength(0);
    expect(hoisted.reclaims).toHaveLength(0);
    expect(document.querySelector(".card-wait")).toBeNull();
  });

  it("Give up: a sign that returns after Back sends nothing", async () => {
    hoisted.signFirst = true;
    await show(DRAWN);
    await sendGivenUp();
    await stuck();
    await press("Back");
    await sign(0);
    expect(hoisted.submitted).toHaveLength(0);
    expect(hoisted.settles).toHaveLength(0);
    expect(soldRecord(ports.store, PLAYER, CARD)).toBeUndefined();
  });

  it("Collect: a sign that returns after Back sends nothing", async () => {
    hoisted.signFirst = true;
    await show(null);
    await pressCollect();
    await stuck();
    await press("Back");
    await sign(0);
    expect(hoisted.submitted).toHaveLength(0);
    expect(hoisted.collects).toHaveLength(0);
    expect(loadReceipt(PLAYER, "collect")).toBeUndefined();
  });

  it("there is no Back once the signature is back and the transaction is on its way", async () => {
    hoisted.signFirst = true;
    await show(DRAWN);
    await press("Repay ($10.10)");
    await sign(0);
    expect(hoisted.submitted).toHaveLength(1);
    await act(async () => vi.advanceTimersByTime(60_000));
    expect([...document.querySelectorAll(".card-wait button")]).toHaveLength(0);
  });

  it("after leaving a stuck Give up, the question closes on Back and on Escape", async () => {
    hoisted.signFirst = true;
    await show(DRAWN);
    await sendGivenUp();
    await stuck();
    await press("Back");
    const open = () => document.querySelector("dialog[open]");
    expect(open()).not.toBeNull();
    const dialogBack = [...(open() as Element).querySelectorAll("button")].find(
      (b) => b.textContent === "Back",
    );
    expect(dialogBack?.hasAttribute("disabled")).toBe(false);
    await act(async () => (dialogBack as HTMLButtonElement).click());
    expect(open()).toBeNull();
    await sign(0);

    await sendGivenUp();
    await stuck();
    await press("Back");
    expect(open()).not.toBeNull();
    await act(async () => (open() as Element).dispatchEvent(new Event("cancel", { cancelable: true })));
    expect(open()).toBeNull();
  });

  it("after leaving, Repay works again", async () => {
    hoisted.signFirst = true;
    await show(DRAWN);
    await press("Repay ($10.10)");
    await stuck();
    await press("Back");
    await press("Repay ($10.10)");
    expect(document.querySelector(".card-wait")).not.toBeNull();
    expect(hoisted.signs).toHaveLength(2);
  });

  it("after leaving, Collect works again", async () => {
    hoisted.signFirst = true;
    await show(null);
    await pressCollect();
    await stuck();
    await press("Back");
    await pressCollect();
    expect(document.querySelector(".card-wait")).not.toBeNull();
    expect(hoisted.signs).toHaveLength(2);
  });

  it("an old run's late sign cannot disturb the new run", async () => {
    hoisted.signFirst = true;
    await show(DRAWN);
    await press("Repay ($10.10)");
    await stuck();
    await press("Back");
    await press("Repay ($10.10)");
    await sign(0);
    expect(hoisted.submitted).toHaveLength(0);
    expect(dots()).toEqual(["now", "todo"]);
    expect(document.querySelector(".card-wait .card-wait-hint")).toBeNull();
  });
});

describe("a send whose answer was lost, then the Loan found closed", () => {
  it("never says it was not repaid or not sold", async () => {
    await show(DRAWN);
    await press("Repay ($10.10)");
    ports.set({ loan: null });
    const { SendMaybeLanded } = await import("../src/lib/rpcRetry");
    await act(async () => hoisted.reclaims[0].reject(new SendMaybeLanded()));
    expect(text()).toContain("We can't tell yet if it went through");
    expect(text()).not.toContain("was not repaid");
    expect(text()).not.toContain("was not sold");
  });

  it("the same for Give up", async () => {
    await show(DRAWN);
    await sendGivenUp();
    ports.set({ loan: null });
    const { SendMaybeLanded } = await import("../src/lib/rpcRetry");
    await act(async () => hoisted.settles[0].reject(new SendMaybeLanded()));
    expect(text()).toContain("We can't tell yet if it went through");
    expect(text()).not.toContain("was not sold");
  });
});

it("recovers an existing Loan after creator reset and completes repayment and receipt", async () => {
  const { publicPageRead } = await import("../src/lib/data/community");
  const { newDataClient } = await import("../src/lib/data/client");
  const client = newDataClient();
  const page = publicPageRead(CARD);
  const published = {
    id: "f".repeat(32),
    revision: 2,
    draft: { mint: CARD, actions: { borrow: true, ripAgain: true, split: true } },
  };
  const read = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json(published))
    .mockResolvedValueOnce(Response.json({ error: "Unpublished" }, { status: 404 }));
  try {
    expect(await client.fetchQuery(page)).toEqual(published);
    await show(DRAWN);
    expect(await client.fetchQuery(page)).toBeNull();
    act(() => root.unmount());
    root = createRoot(host);
    await show(DRAWN);
    await press("Repay ($10.10)");
    await act(async () => hoisted.reclaims[0].resolve("confirmed"));
    await press("See your receipt");
    expect(text()).toContain("Card returned receipt");
  } finally {
    read.mockRestore();
    client.clear();
  }
});
