"use client";

import { isAddress } from "@solana/kit";
import { useEffect, useRef, useState } from "react";
import { parseUsdc } from "@/lib/money";
import { MAX_PREVIEW_DUE, typedUsdc } from "@/lib/walletPreview";
import type { VerdictsReport } from "@/server/tokenVerdicts";
import { Button } from "./Button";
import { CurrencyPicker } from "./CurrencyPicker";
import { PreviewConnect } from "./PreviewConnect";
import { PreviewVerdicts, PreviewWaiting, type QuoteState } from "./PreviewVerdicts";
import { SiteHeader } from "./SiteHeader";
import "./walletPreview.css";
import { InPlace } from "./InPlace";
import { ToastOf } from "./Toasts";

const PRICE_CHIPS = ["25", "50", "100", "250", "custom"] as const;
type PriceChip = (typeof PRICE_CHIPS)[number];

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
    chooseCurrency?: boolean;
  };
}) {
  const [wallet, setWallet] = useState(fixture?.address ?? "");
  const [price, setPrice] = useState<PriceChip>(fixture?.custom === undefined ? "25" : "custom");
  const [custom, setCustom] = useState(fixture?.custom ?? "");
  const [currency, setCurrency] = useState("usd");
  const [state, setState] = useState<PreviewState>(fixture?.state ?? { kind: "idle" });
  const request = useRef<AbortController | undefined>(undefined);
  const results = useRef<HTMLDivElement>(null);
  useEffect(() => () => request.current?.abort(), []);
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
  const pick = (chip: PriceChip) => {
    reset();
    setPrice(chip);
  };
  const changeWallet = (address: string) => {
    reset();
    setWallet(address);
  };
  const validAddress = isAddress(wallet.trim());
  const due = validPackPrice(price === "custom" ? custom.replaceAll(",", "") : price);
  const check = async () => {
    if (!validAddress || !due || state.kind === "loading") return;
    reset();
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
            <fieldset className="preview-prices">
              <legend>
                Pack price <span className="preview-unit">USDC</span>
              </legend>
              <div>
                {PRICE_CHIPS.map((n) => (
                  <Button
                    key={n}
                    size="chip"
                    selected={price === n}
                    aria-pressed={price === n}
                    onClick={() => pick(n)}
                  >
                    {n === "custom" ? "Custom" : n}
                  </Button>
                ))}
              </div>
            </fieldset>
            {price === "custom" && (
              <label>
                Amount
                <span className="preview-amount">
                  <input
                    inputMode="decimal"
                    autoComplete="off"
                    value={custom}
                    placeholder="0.00"
                    maxLength={20}
                    onChange={(e) => {
                      reset();
                      setCustom(typedUsdc(e.target.value));
                    }}
                  />
                  <span aria-hidden="true">USDC</span>
                </span>
              </label>
            )}
            <div className="preview-currency">
              <span id="preview-currency-label">Currency</span>
              <CurrencyPicker
                value={currency}
                labelledBy="preview-currency-label"
                initiallyOpen={fixture?.chooseCurrency}
                onChange={(c) => {
                  reset();
                  setCurrency(c);
                }}
              />
            </div>
            {wallet.trim() && !validAddress ? (
              <InPlace because="field">Enter a valid Solana wallet address.</InPlace>
            ) : null}
            {custom && !due ? (
              <InPlace because="field">
                Enter an amount above zero, up to 100,000 USDC, with at most six decimal places.
              </InPlace>
            ) : null}
            <Button
              type="submit"
              disabled={!validAddress || !due}
              variant="primary"
              pending={state.kind === "loading"}
            >
              {state.kind === "loading" ? "Checking wallet" : "Check wallet"}
            </Button>
            <ToastOf words={state.kind === "error" && state.message} />
          </form>
          <div
            aria-live="polite"
            ref={results}
            className={state.kind === "loading" || state.kind === "ready" ? "preview-receipt" : undefined}
          >
            {state.kind === "loading" && <PreviewWaiting />}
            {state.kind === "ready" && <PreviewVerdicts report={state.report} initialQuote={state.quote} />}
          </div>
        </div>
      </main>
    </div>
  );
}

function validPackPrice(amount: string) {
  try {
    const due = parseUsdc(amount);
    return due > 0n && due <= MAX_PREVIEW_DUE ? due : undefined;
  } catch {
    return undefined;
  }
}
