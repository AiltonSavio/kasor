// @vitest-environment happy-dom
import { act, StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, onTestFinished, vi } from "vitest";
import { useCheckoutRun } from "@/components/tokens/useCheckoutRun";
import { checkoutPorts, offer, revealed, sold } from "./helpers/checkout-ports";
import { opened, paid, shelfPorts } from "./helpers/shelf-ports";

function Card({ f, notified }: { f: ReturnType<typeof checkoutPorts>; notified: () => void }) {
  const { run } = useCheckoutRun(f.ports);
  const view = run.card({
    card: "otter",
    owner: "Ana",
    wallet: "Ana",
    finding: false,
    disconnected: false,
    settled: true,
    buyback: offer.buyback,
  });
  useEffect(() => view.sync(notified));
  return (
    <>
      <button type="button" onClick={view.keep}>
        Keep
      </button>
      <button type="button" onClick={view.recover}>
        Recover
      </button>
      <button type="button" onClick={view.moves.sell}>
        Sell
      </button>
      <button type="button" onClick={view.moves.keepUsdc}>
        Keep USDC
      </button>
      <button type="button" onClick={view.moves.quote}>
        Quote
      </button>
      <button type="button" onClick={view.moves.swap}>
        Swap
      </button>
    </>
  );
}
function Shelf({ f }: { f: ReturnType<typeof shelfPorts> }) {
  const { run } = useCheckoutRun(f.ports);
  const shelf = run.shelf(f.facts, f.io);
  useEffect(() => {
    void shelf.sync();
  });
  return (
    <>
      <button type="button" onClick={shelf.rip}>
        {shelf.ripButton.label}
      </button>
      <button
        type="button"
        onClick={async () => {
          await shelf.check(25000000n, 12200000n);
          f.log.push("sign input");
          await shelf.send(Uint8Array.of(1), 42n);
          f.facts.balance = 25000000n;
          f.facts.input = "swapped";
          await shelf.pay();
        }}
      >
        Swap
      </button>
    </>
  );
}
async function mount(screen: React.ReactElement) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  onTestFinished(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  });
  const render = async (key: number) =>
    act(async () => root.render(<StrictMode key={key}>{screen}</StrictMode>));
  await render(1);
  async function click(label: string) {
    const button = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === label);
    expect(button?.disabled).toBe(false);
    await act(async () => button?.click());
  }
  return { click, render };
}
const session = "/api/checkout/sessions/pack";
const read = ["GET", session];
const keep = ["POST", `${session}/keep`, { secret: "secret" }];
const keepUsdc = ["POST", `${session}/keep-usdc`, { secret: "secret" }];
const direct = ["POST", "/api/checkout/sessions", { wallet: "Ana", destination: "mint", source: "direct" }];
const proof = { wallet: "Ana", payload: JSON.stringify({ action: "recover", id: "pack" }) };
it.each(["Keep", "Recover", "Sell", "Keep USDC", "Swap"] as const)(
  "StrictMode runs %s once",
  async (move) => {
    const f = checkoutPorts(move === "Keep USDC" || move === "Swap" ? sold : revealed);
    if (move === "Recover") f.ports.cache.forgetSecret();
    const notified = vi.fn();
    const { click, render } = await mount(<Card f={f} notified={notified} />);
    if (move === "Swap") await click("Quote");
    await click(move);
    if (move === "Sell") {
      await act(async () => f.put(sold));
      await act(async () => f.put({ ...sold }));
      expect(notified).toHaveBeenCalledTimes(1);
      await render(2);
      expect(notified).toHaveBeenCalledTimes(2);
    }
    const expected = {
      Keep: [keep],
      Recover: [
        ["POST", "/api/checkout/pages", proof],
        ["POST", "/api/checkout/pages", { ...proof, message: "challenge", signature: "proof" }],
      ],
      Sell: [
        read,
        ["POST", `${session}/sold`, { secret: "secret", signature: "signature", sellFor: "usdc" }],
        read,
        keepUsdc,
      ],
      "Keep USDC": [keepUsdc],
      Swap: [
        ["POST", `${session}/swap-quote`, { secret: "secret" }],
        ["POST", `${session}/swap`, { secret: "secret", approvalId: "approval", signedTransaction: "DA==" }],
      ],
    };
    expect(f.requests).toEqual(expected[move]);
    expect(f.log.filter((x) => x.startsWith("sign"))).toEqual(
      { Sell: ["sign sale"], Swap: ["sign swap"], Recover: ["sign proof"], Keep: [], "Keep USDC": [] }[move],
    );
  },
);
it.each(["pay", "input", "wait", "resume", "drop"] as const)("StrictMode shelf %s", async (move) => {
  const f = shelfPorts(
    move === "wait"
      ? { ...opened, confirming: { code: "one" } }
      : move === "resume"
        ? revealed
        : move === "drop"
          ? opened
          : undefined,
  );
  if (move === "drop") f.facts.heldElsewhere = true;
  if (move === "input") f.facts.balance = 12800000n;
  const { click } = await mount(<Shelf f={f} />);
  if (move === "wait") {
    await act(async () => f.put(paid));
    await act(async () => f.put(revealed));
  } else if (move === "pay" || move === "input") {
    await click("Rip · $25");
    if (move === "input") await click("Swap");
  }
  const delivery = ["begin pay", "sign payment pack", "confirming", "save", "land pack otter", "refresh"];
  expect(f.log).toEqual(
    {
      wait: ["begin confirming", "opening", "land pack otter"],
      resume: ["resume pack otter"],
      drop: ["drop"],
      pay: ["address pack", ...delivery],
      input: [
        "address pack",
        "sheet 25000000 false",
        "read",
        "sign input",
        "send input",
        "read",
        ...delivery,
      ],
    }[move],
  );
  expect(f.requests).toEqual(
    move === "pay" ? [direct, read] : move === "input" ? [direct, read, read, read] : [],
  );
});
it("notifies once when the remembered viewer's wallet restores and replaces the ports", async () => {
  const first = checkoutPorts(sold);
  first.ports.wallet = undefined;
  const notified = vi.fn();
  const root = createRoot(document.createElement("div"));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  try {
    for (const f of [first, checkoutPorts(sold)]) {
      await act(async () =>
        root.render(
          <StrictMode>
            <Card f={f} notified={notified} />
          </StrictMode>,
        ),
      );
      expect(notified).toHaveBeenCalledTimes(1);
    }
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
