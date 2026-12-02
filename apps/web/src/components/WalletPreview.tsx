"use client";

import { isAddress } from "@solana/kit";
import { useEffect, useRef, useState } from "react";
import { FIAT } from "@/lib/localMoney";
import { parseUsdc } from "@/lib/money";
import { POUCH_PRICES } from "@/lib/pouches";
import type { VerdictsReport } from "@/server/tokenVerdicts";
import { Button } from "./Button";
import { PreviewConnect } from "./PreviewConnect";
import { PreviewSkeleton, PreviewVerdicts, type QuoteState } from "./PreviewVerdicts";
import { SiteHeader } from "./SiteHeader";
import "./walletPreview.css";

export type PreviewState =
  | { kind: "idle" | "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; report: VerdictsReport; quote?: QuoteState };

export function WalletPreview({
  fixture,
}: {
  fixture?: {
    state?: PreviewState;
    address?: string;
    custom?: string;
    chooseWallet?: boolean;
  };
}) {
  const [wallet, setWallet] = useState(fixture?.address ?? "");
  const [price, setPrice] = useState(fixture?.custom === undefined ? String(POUCH_PRICES[0]) : "custom");
  const [custom, setCustom] = useState(fixture?.custom ?? "");
  const [currency, setCurrency] = useState("usd");
  const [state, setState] = useState<PreviewState>(fixture?.state ?? { kind: "idle" });
  const request = useRef<AbortController | undefined>(undefined);
  const results = useRef<HTMLDivElement>(null);
  useEffect(() => () => request.current?.abort(), []);
  // On a phone the results open below the form: bring their top up once they arrive.
  useEffect(() => {
    const slot = results.current;
    if (state.kind !== "ready" || fixture || !slot) return;
    if (slot.getBoundingClientRect().top < window.innerHeight * 0.6) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    slot.scrollIntoView({ block: "start", behavior: still ? "auto" : "smooth" });
  }, [state.kind, fixture]);
  const reset = () => {
    request.current?.abort();
    setState({ kind: "idle" });
  };
  const changeWallet = (address: string) => {
    reset();
    setWallet(address);
  };
  const check = async () => {
    reset();
    if (!isAddress(wallet.trim())) {
      setState({ kind: "error", message: "Enter a valid Solana wallet address." });
      return;
    }
    let due: bigint;
    try {
      due = parseUsdc(price === "custom" ? custom : price);
      if (due <= 0n || due > 100_000_000_000n) throw new Error();
    } catch {
      setState({
        kind: "error",
        message: "Enter an amount above zero, up to 100,000 USDC, with at most six decimal places.",
      });
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setState({ kind: "loading" });
    const query = new URLSearchParams({
      wallet: wallet.trim(),
      due: String(due),
      currency,
      locale: navigator.language,
    });
    try {
      const r = await fetch(`/api/tokens/verdicts?${query}`, {
        method: "GET",
        signal: controller.signal,
        cache: "no-store",
      });
      const body = await r.json();
      if (!controller.signal.aborted)
        setState(
          r.ok
            ? { kind: "ready", report: body }
            : { kind: "error", message: body.error || "Couldn’t read this wallet. Try again." },
        );
    } catch {
      if (!controller.signal.aborted)
        setState({ kind: "error", message: "Couldn’t read this wallet. Try again." });
    }
  };
  return (
    <div className="page">
      <SiteHeader hideWallet />
      <main className="wallet-preview">
        <h1>Check a wallet</h1>
        <p className="preview-intro">
          See which tokens in a Solana mainnet wallet could cover a Pack. There’s nothing to sign.
        </p>
        <div className="preview-grid">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void check();
            }}
          >
            <div className="preview-address">
              <label htmlFor="preview-wallet">Wallet address</label>
              <PreviewConnect onAddress={changeWallet} initiallyOpen={fixture?.chooseWallet} />
            </div>
            <input
              id="preview-wallet"
              value={wallet}
              onChange={(e) => changeWallet(e.target.value)}
              placeholder="Paste a Solana address"
              spellCheck={false}
              autoCapitalize="none"
              autoComplete="off"
            />
            <div className="preview-fields">
              <label>
                Pack price
                <select
                  value={price}
                  onChange={(e) => {
                    reset();
                    setPrice(e.target.value);
                  }}
                >
                  {POUCH_PRICES.map((n) => (
                    <option key={n} value={n}>
                      {n.toLocaleString("en-US")} USDC
                    </option>
                  ))}
                  <option value="custom">Custom amount</option>
                </select>
              </label>
              <label>
                Currency
                <select
                  value={currency}
                  onChange={(e) => {
                    reset();
                    setCurrency(e.target.value);
                  }}
                >
                  {[...FIAT].map((c) => (
                    <option value={c} key={c}>
                      {c.toUpperCase()}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {price === "custom" && (
              <label>
                Amount in USDC
                <input
                  inputMode="decimal"
                  value={custom}
                  placeholder="20.20"
                  maxLength={20}
                  onChange={(e) => {
                    reset();
                    setCustom(e.target.value);
                  }}
                />
              </label>
            )}
            <Button type="submit" size="compact" variant="primary" pending={state.kind === "loading"}>
              {state.kind === "loading" ? "Checking wallet" : "Check wallet"}
            </Button>
            {state.kind === "error" && <p role="alert">{state.message}</p>}
          </form>
          <div aria-live="polite" ref={results} className="preview-results-slot">
            {state.kind === "loading" && <PreviewSkeleton />}
            {state.kind === "ready" && <PreviewVerdicts report={state.report} initialQuote={state.quote} />}
          </div>
        </div>
      </main>
    </div>
  );
}
