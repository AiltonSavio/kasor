import { SWAP_FAILED, SWAP_UNKNOWN, type SheetState } from "../../src/lib/tokenPay";
import { ATTRIBUTION, type TokenVerdict, type VerdictsReport } from "../../src/server/tokenVerdicts";

// Ben rips a $25 pack holding 12.80 USDC: 12.20 short. He holds SOL (can pay), TROLL (thin market) and XORA (can't pay).
const token = (
  symbol: string,
  verdict: TokenVerdict["verdict"],
  reason: string,
  held: { amount: string; decimals: number; image?: string },
): TokenVerdict => ({
  mint: `${symbol}-mint`,
  symbol,
  ...held,
  valueUsd: 40,
  value: "$40.00",
  verdict,
  reason,
  ...(verdict === "cant-pay" ? {} : { spend: "169000000", cost: "$12.20" }),
});
export const BEN_REPORT: VerdictsReport = {
  wallet: "6YydC5XUZ4iNwYUmQBZ8nZBUvxNkJ5hRHDLQ4LDoSXdA",
  due: "25000000",
  usdcHeld: "12800000",
  short: "12200000",
  gap: "$12.20",
  dueLocal: "$25.00",
  heldLocal: "$12.80",
  currency: "usd",
  tokens: [
    token("SOL", "can-pay", "Worth $40.00. About $12.20 of it covers the gap.", {
      amount: "554100000",
      decimals: 9,
      image: "https://coin-images.coingecko.com/coins/images/21629/large/solana.jpg?1696520989",
    }),
    token("TROLL", "thin-market", "Its market holds $900.00. Selling about $12.40 of it would move the price 2.7%.", {
      amount: "640000000",
      decimals: 6,
      image: "https://coin-images.coingecko.com/coins/images/55282/large/Untitled_design.png?1777015928",
    }),
    token("XORA", "cant-pay", "It is frozen in your wallet, so it can't be sold.", { amount: "9950000000", decimals: 6 }),
  ],
  notListed: 0,
  incomplete: false,
  attribution: ATTRIBUTION,
};
const report = BEN_REPORT;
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

const brs = token("BRS", "can-pay", "Worth $40.00. About $12.20 of it covers the gap.", {
  amount: "48000000000",
  decimals: 6,
});

const cantPay = report.tokens.map((t) => ({ ...t, verdict: "cant-pay" as const }));

/** The sheet in each of its states, for the tests and the fixture screens (`/dev/screens/token-pay-<state>`). */
export const STATES: Record<string, SheetState> = {
  "no-funds": { step: "no-funds", ticker: "BRS", due: 25_000_000n, held: 0n },
  "short-usdc": { step: "no-funds", ticker: "BRS", due: 25_000_000n, held: 12_800_000n },
  loading: { step: "loading" },
  error: { step: "error", words: "Token prices can't be read right now. Try again in a minute." },
  list: { step: "list", report },
  quoting: { step: "quoting", report, token: sol },
  quote: { step: "quote", report, token: sol, quote: exactOut },
  thin: { step: "quote", report, token: { ...troll, decimals: 6 }, quote: exactIn },
  approving: { step: "swapping", report, token: sol, quote: exactOut, phase: "approving" },
  confirming: { step: "swapping", report, token: sol, quote: exactOut, phase: "confirming" },
  declined: { step: "quote", report, token: sol, quote: exactOut, note: "You declined in your wallet. Nothing was paid." },
  // The price moved before the press: the fresh quote spends over 3% more, so its amounts are shown for one more press.
  moved: { step: "quote", report, token: sol, quote: { ...exactOut, spendMax: 180_000_000n }, moved: true },
  failed: { step: "failed", report, token: sol, words: SWAP_FAILED },
  unknown: { step: "unknown", words: SWAP_UNKNOWN },
  none: { step: "list", report: { ...report, tokens: cantPay } },
  refused: {
    step: "list",
    report,
    refused: { mint: "SOL-mint", words: "No swap route to USDC now." },
  },
  // Ana on BRS's own page: the sheet lists BRS alone, and its only pool has lost its USDC since the report was read.
  "refused-only": {
    step: "list",
    report: { ...report, tokens: [brs] },
    refused: { mint: "BRS-mint", words: "No swap route to USDC now." },
  },
  // The same, from a wallet that holds no USDC at all.
  "refused-no-usdc": {
    step: "list",
    report: { ...report, usdcHeld: "0", short: "25000000", gap: "$25.00", heldLocal: "$0.00", tokens: [brs] },
    refused: { mint: "BRS-mint", words: "No swap route to USDC now." },
  },
  // She chose BRS over the $30.00 USDC she holds, which pays for the Pack by itself.
  "refused-covered": {
    step: "list",
    report: { ...report, usdcHeld: "30000000", short: "25000000", gap: "$25.00", heldLocal: "$30.00", tokens: [brs] },
    refused: { mint: "BRS-mint", words: "No swap route to USDC now." },
  },
  // The fresh quote at the press spends more SOL than Ben holds now.
  short: {
    step: "list",
    report,
    refused: { mint: "SOL-mint", words: "You don't hold enough of it to cover the gap.", needed: 600_000_000n },
  },
};

// Carla takes the $6.36 Scarce seat of a filling split with a token. The seat is covered in full whatever USDC she holds (`cover=whole`).
const seatReport: VerdictsReport = {
  ...report,
  due: "6360000",
  short: "6360000",
  gap: "$6.36",
  dueLocal: "$6.36",
  tokens: [
    { ...report.tokens[0], spend: "88100000", cost: "$6.36", reason: "Worth $40.00. About $6.36 of it covers the gap." },
    {
      ...report.tokens[1],
      spend: "103200000",
      cost: "$6.45",
      reason: "Its market holds $900.00. Selling about $6.45 of it would move the price 1.4%.",
    },
    report.tokens[2],
  ] as TokenVerdict[],
};
const [seatSol, seatTroll] = seatReport.tokens as [TokenVerdict, TokenVerdict];
const seatQuote = { mode: "ExactOut", spendMax: 88_100_000n, receiveMin: 6_360_000n, impact: 0, raw: {} } as const;
const seatThinQuote = {
  mode: "ExactIn",
  spendMax: 103_200_000n,
  receiveMin: 6_370_000n,
  impact: 0.014,
  raw: {},
} as const;

/** The sheet over a Pack Split seat: `/dev/screens/split-token-<state>`. */
export const SEAT_STATES: Record<string, SheetState> = {
  list: { step: "list", report: seatReport },
  quote: { step: "quote", report: seatReport, token: seatSol, quote: seatQuote },
  thin: { step: "quote", report: seatReport, token: seatTroll, quote: seatThinQuote },
  none: {
    step: "list",
    report: {
      ...seatReport,
      tokens: [
        { ...seatSol, verdict: "cant-pay", reason: "Worth $3.10. Covering the gap takes about $6.55.", value: "$3.10" },
        {
          ...seatTroll,
          verdict: "cant-pay",
          reason: "Its market holds $200.00. Selling about $6.74 of it would move the price 6.0%: too much to pay with.",
        },
        report.tokens[2] as TokenVerdict,
      ].map(({ spend: _s, cost: _c, ...t }) => t as TokenVerdict),
    },
  },
};
