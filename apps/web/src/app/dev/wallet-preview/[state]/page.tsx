import { notFound } from "next/navigation";
import { type PreviewState, WalletPreview } from "@/components/WalletPreview";
import { WSOL_MINT } from "@/lib/tokenVerdict";
import { ATTRIBUTION, type VerdictsReport } from "@/server/tokenVerdicts";

import { FixtureReady } from "./FixtureReady";
import { FixtureWallet } from "./FixtureWallet";

const wallet = "11111111111111111111111111111111";
const sol = {
  mint: WSOL_MINT,
  symbol: "SOL",
  // A local picture: fixture screens never load CoinGecko's image hosts.
  image:
    "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA0MCA0MCI+PGNpcmNsZSBjeD0iMjAiIGN5PSIyMCIgcj0iMjAiIGZpbGw9IiMxNDE4MjAiLz48cGF0aCBkPSJNMTIgMTRoMTZsLTMgM0g5ek0xMiAyM2gxNmwtMyAzSDl6IiBmaWxsPSIjOWI2Y2YwIi8+PHBhdGggZD0iTTE1IDE4LjVoMTZsLTMgM0gxMnoiIGZpbGw9IiMzZGRjYjQiLz48L3N2Zz4=",
  decimals: 9,
  amount: "400000000",
  valueUsd: 30,
  value: "$30.00",
  verdict: "can-pay",
  reason: "Worth $30.00. About $17.00 of it covers the gap.",
  cost: "$17.00",
  previewCost: "$17.51",
  spend: "226666667",
} as const;
const report: VerdictsReport = {
  wallet,
  due: "25000000",
  usdcHeld: "8000000",
  short: "17000000",
  gap: "$17.00",
  dueLocal: "$25.00",
  heldLocal: "$8.00",
  currency: "usd",
  notListed: 0,
  attribution: ATTRIBUTION,
  tokens: [
    sol,
    {
      ...sol,
      mint: "thin",
      symbol: "BONK",
      image: undefined,
      valueUsd: 24.1,
      value: "$24.10",
      verdict: "thin-market",
      reason: "Its market holds $1,500. Selling about $17.38 of it would move the price 2.2%.",
    },
    {
      ...sol,
      mint: "small",
      symbol: "WIF",
      image: undefined,
      verdict: "cant-pay",
      valueUsd: 2,
      value: "$2.00",
      reason: "Worth $2.00. Covering the gap takes about $17.51.",
    },
  ],
};
const cases: Record<string, PreviewState> = {
  start: { kind: "idle" },
  connect: { kind: "idle" },
  wallets: { kind: "idle" },
  custom: { kind: "idle" },
  currency: { kind: "idle" },
  loading: { kind: "loading" },
  error: { kind: "error", message: "Token prices can't be read right now. Try again in a minute." },
  covered: {
    kind: "ready",
    // A wallet that holds enough USDC is not priced, so its unpriced tokens are not mentioned.
    report: {
      ...report,
      short: "0",
      gap: "$0.00",
      usdcHeld: "30000000",
      heldLocal: "$30.00",
      tokens: [],
      notListed: 227,
    },
  },
  empty: { kind: "ready", report: { ...report, tokens: [] } },
  list: { kind: "ready", report },
  "quote-loading": { kind: "ready", report, quote: { kind: "loading", mint: sol.mint } },
  "quote-error": { kind: "ready", report, quote: { kind: "error", mint: sol.mint } },
  quote: {
    kind: "ready",
    report,
    quote: {
      kind: "ready",
      mint: sol.mint,
      at: "2026-12-02T12:00:00Z",
      quote: { spend: "233466667", expected: "17510000", minimum: "17334900" },
    },
  },
  "quote-short": {
    kind: "ready",
    report,
    quote: {
      kind: "ready",
      mint: sol.mint,
      at: "2026-12-02T12:00:00Z",
      quote: { spend: "233466667", expected: "17050000", minimum: "16879500" },
    },
  },
};
export default async function Page({ params }: { params: Promise<{ state: string }> }) {
  const { state } = await params;
  if (process.env.NODE_ENV === "production" || !Object.hasOwn(cases, state)) notFound();
  return (
    <>
      <FixtureReady />
      {state === "wallets" && <FixtureWallet />}
      <WalletPreview
        fixture={{
          state: cases[state],
          address: ["start", "connect", "wallets", "currency"].includes(state) ? "" : wallet,
          custom: state === "custom" ? "1,250.50" : undefined,
          chooseWallet: state === "connect" || state === "wallets",
          chooseCurrency: state === "currency",
        }}
      />
    </>
  );
}
