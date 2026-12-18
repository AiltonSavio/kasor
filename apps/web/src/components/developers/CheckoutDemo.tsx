"use client";

import { type CheckoutResult, type Deposit, openPackCheckout, readCheckoutReturn } from "@kasor/checkout";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { DEMO_DEFAULTS, type DemoSwitches, readSwitches } from "@/lib/checkout/demoLook";
import { unresolvedSwapWords } from "@/lib/checkout/soldSale";
import { formatUsdc, soldUsdc } from "@/lib/money";
import { CHECKOUT_DEMO, DEVELOPERS_CHECKOUT } from "@/lib/routes";
import { SOL, TokenAmount } from "../TokenAmount";
import { LookSwitches } from "./LookSwitches";
import "./demo.css";

const BALANCE_KEY = "kasor:checkout-demo-balance";
const LOOK_KEY = "kasor:checkout-demo-look";

/** The switches as this browser last left them; anything unreadable is the window without a look. */
function savedSwitches(): DemoSwitches {
  try {
    return readSwitches(JSON.parse(localStorage.getItem(LOOK_KEY) ?? "null"));
  } catch {
    return DEMO_DEFAULTS;
  }
}
const START = 1_000_000_000n;

const post = async (path: string, body: unknown) => {
  const res = await fetch(`/api/checkout/demo/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return {
    ok: res.ok,
    body: (await res.json().catch(() => ({}))) as {
      session?: string;
      error?: string;
      credited?: string;
      swapUnverified?: true;
      state?: string;
      deposit?: Deposit;
    },
  };
};

/**
 * A pretend perps app with the checkout's button, on Kasor's own site. It credits only what its server claimed from
 * Kasor with the demo app's key: the sale read from the chain, once. Its balance is kept in this browser.
 */
export function CheckoutDemo() {
  const [balance, setBalance] = useState<bigint>();
  const [note, setNote] = useState<ReactNode>("");
  const [busy, setBusy] = useState(false);
  const held = useRef(START);
  const [switches, setSwitches] = useState<DemoSwitches>(DEMO_DEFAULTS);
  const choose = (next: DemoSwitches) => {
    setSwitches(next);
    localStorage.setItem(LOOK_KEY, JSON.stringify(next));
  };

  const keep = useCallback((next: bigint) => {
    held.current = next;
    setBalance(next);
    localStorage.setItem(BALANCE_KEY, next.toString());
  }, []);

  const credit = useCallback(
    async (result: CheckoutResult) => {
      if (!result.session) {
        setNote(
          result.status === "failed"
            ? (result.error ?? "The checkout could not open.")
            : "The checkout was closed. Nothing was deposited.",
        );
        return;
      }
      const answer = await post("credit", { session: result.session });
      if (!answer.ok || answer.body.credited === undefined) {
        setNote(answer.body.error ?? "The deposit could not be checked.");
        return;
      }
      if (answer.body.swapUnverified) {
        setNote(unresolvedSwapWords("SOL"));
        return;
      }
      const credited = BigInt(answer.body.credited);
      const deposit = answer.body.deposit;
      if (credited > 0n) keep(held.current + credited);
      setNote(
        credited > 0n ? (
          deposit ? (
            <>
              Deposited{" "}
              <TokenAmount amount={BigInt(deposit.amount)} decimals={deposit.decimals} token={SOL} />.
            </>
          ) : (
            `Deposited ${soldUsdc(credited)}.`
          )
        ) : answer.body.state === "kept" ? (
          "You kept the Card. Nothing was deposited."
        ) : (
          "Nothing was deposited."
        ),
      );
    },
    [keep],
  );

  useEffect(() => {
    setSwitches(savedSwitches());
    const saved = localStorage.getItem(BALANCE_KEY);
    keep(saved && /^\d+$/.test(saved) ? BigInt(saved) : START);
    const returned = readCheckoutReturn();
    if (returned) void credit(returned);
  }, [credit, keep]);

  const deposit = () => {
    setNote("");
    setBusy(true);
    void openPackCheckout({
      kasorUrl: window.location.origin,
      session: async () => {
        const answer = await post("session", {
          returnUrl: `${window.location.origin}${CHECKOUT_DEMO}`,
          look: switches,
        });
        if (!answer.body.session) throw new Error(answer.body.error ?? "The checkout could not open.");
        return answer.body.session;
      },
    })
      .then(credit)
      .finally(() => setBusy(false));
  };

  return (
    <main className="demo">
      <header>
        <h1>Demo Perps</h1>
        <p className="demo-tag">Practice trading account</p>
      </header>
      <section className="demo-card">
        <p className="demo-label">Account balance</p>
        <p className="demo-balance">{balance === undefined ? "…" : formatUsdc(balance)}</p>
        <p className="demo-tag" aria-live="polite">
          {note}
        </p>
      </section>
      <section className="demo-card">
        <h2>Deposit</h2>
        <p>Open a trading card pack, sell the Card, and deposit the proceeds here.</p>
        <button type="button" className="demo-button" onClick={deposit} disabled={busy}>
          Deposit with a pack
        </button>
      </section>
      <section className="demo-card">
        <h2>How the checkout looks</h2>
        <p>
          This app's server sets it when it opens each checkout. The first of each is Kasor's window as it
          comes.
        </p>
        <LookSwitches value={switches} onChange={choose} />
      </section>
      <p className="demo-tag">
        This page stands for another app. How to add the button to yours:{" "}
        <a href={DEVELOPERS_CHECKOUT}>Pack checkout</a>
      </p>
    </main>
  );
}
