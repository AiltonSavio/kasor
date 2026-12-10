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
const report: VerdictsReport = {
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
    token("XORA", "cant-pay", "Its market opened 20 hours ago: too new to trust its price.", { amount: "9950000000", decimals: 6 }),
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

// Carla takes a $6.95 seat with a token. The seat is covered in full whatever USDC she holds (`cover=whole`).
const seatReport: VerdictsReport = {
  ...report,
  due: "6950000",
  short: "6950000",
  gap: "$6.95",
  dueLocal: "$6.95",
  tokens: [
    { ...report.tokens[0], spend: "96300000", cost: "$6.95", reason: "Worth $40.00. About $6.95 of it covers the gap." },
    {
      ...report.tokens[1],
      spend: "720000000",
      cost: "$7.06",
      reason: "Its largest pool holds $900.00. Selling about $7.06 of it would move the price 1.5%.",
    },
    report.tokens[2],
  ] as TokenVerdict[],
};
const [seatSol, seatTroll] = seatReport.tokens as [TokenVerdict, TokenVerdict];
const seatQuote = { mode: "ExactOut", spendMax: 96_300_000n, receiveMin: 6_950_000n, impact: 0, raw: {} } as const;
const seatThinQuote = {
  mode: "ExactIn",
  spendMax: 720_000_000n,
  receiveMin: 6_960_000n,
  impact: 0.015,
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
        { ...seatSol, verdict: "cant-pay", reason: "Worth $3.10. Covering the gap takes about $7.16.", value: "$3.10" },
        {
          ...seatTroll,
          verdict: "cant-pay",
          reason: "Its largest pool holds $200.00. Selling about $7.40 of it would move the price 6.5%: too much to pay with.",
        },
        { ...(report.tokens[2] as TokenVerdict), reason: "Only 185 wallets hold it: too few for a fair price." },
      ].map(({ spend: _s, cost: _c, ...t }) => t as TokenVerdict),
    },
  },
};
