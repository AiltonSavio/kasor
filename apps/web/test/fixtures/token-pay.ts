import { SWAP_FAILED, SWAP_UNKNOWN, type SheetState } from "../../src/lib/tokenPay";
import { ATTRIBUTION, type TokenVerdict, type VerdictsReport } from "../../src/server/tokenVerdicts";

// Ben rips a $25 pack holding 12.80 USDC: 12.20 short. He holds SOL (can pay), TROLL (thin market) and XORA (can't pay).
const token = (symbol: string, verdict: TokenVerdict["verdict"], reason: string): TokenVerdict => ({
  mint: `${symbol}-mint`,
  symbol,
  amount: "1000000000",
  decimals: 9,
  valueUsd: 40,
  value: "$40.00",
  verdict,
  reason,
  ...(verdict === "cant-pay" ? {} : { spend: "169000000", cost: "$12.20" }),
});
const report: VerdictsReport = {
  wallet: "6YydC5XUZ4iNwYUmQBZ8nZBUvxNkJ5hRHDLQ4LDoSXdA",
  due: "25000000",
  usdcHeld: "12800000",
  short: "12200000",
  gap: "$12.20",
  dueLocal: "$25.00",
  currency: "usd",
  tokens: [
    token("SOL", "can-pay", "Worth $40.00. About $12.20 of it covers the gap."),
    token(
      "TROLL",
      "thin-market",
      "Its market holds $900.00. Selling about $12.40 of it would move the price 2.7%.",
    ),
    token("XORA", "cant-pay", "Its market opened 20 hours ago: too new to trust its price."),
  ],
  notListed: 0,
  attribution: ATTRIBUTION,
};
const [sol, troll] = report.tokens as [TokenVerdict, TokenVerdict];
const exactOut = {
  mode: "ExactOut",
  spendMax: 170_568_341n,
  receiveMin: 12_200_000n,
  impact: 0,
  raw: {},
} as const;
const exactIn = {
  mode: "ExactIn",
  spendMax: 2_550_754_431n,
  receiveMin: 12_385_101n,
  impact: 0.027,
  raw: {},
} as const;

const cantPay = report.tokens.map((t) => ({ ...t, verdict: "cant-pay" as const }));

/** The sheet in each of its states, for the tests and the fixture screens (`/dev/screens/token-pay-<state>`). */
export const STATES: Record<string, SheetState> = {
  loading: { step: "loading" },
  error: { step: "error", words: "Token prices can't be read right now. Try again in a minute." },
  list: { step: "list", report },
  quoting: { step: "quoting", report, token: sol },
  quote: { step: "quote", report, token: sol, quote: exactOut },
  thin: { step: "quote", report, token: { ...troll, decimals: 6 }, quote: exactIn },
  approving: { step: "swapping", report, token: sol, quote: exactOut, phase: "approving" },
  confirming: { step: "swapping", report, token: sol, quote: exactOut, phase: "confirming" },
  declined: { step: "quote", report, token: sol, quote: exactOut, note: "You declined in your wallet. Nothing was paid." },
  failed: { step: "failed", report, token: sol, words: SWAP_FAILED },
  unknown: { step: "unknown", words: SWAP_UNKNOWN },
  none: { step: "list", report: { ...report, tokens: cantPay } },
  refused: {
    step: "list",
    report,
    refused: { mint: "SOL-mint", words: "No swap route can sell it for USDC right now." },
  },
};
