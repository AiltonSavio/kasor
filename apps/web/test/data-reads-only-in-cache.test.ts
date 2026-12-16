import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, it } from "vitest";

// The reads the client data cache (`src/lib/data`) owns. A screen asks the cache for them; it never fetches them itself.
const READS: Record<string, { pattern: RegExp; use: string }> = {
  "pack list": { pattern: /\breadPacks\(|fetch\(\s*["'`]\/api\/packs["'`?]/, use: "usePackList" },
  "a pack's Cards and pulls": { pattern: /["'`]\/api\/packs\/\$\{/, use: "packPagesRead" },
  "filling splits": { pattern: /\bgetFillingSplits\(/, use: "useFillingSplits" },
  "split prices": { pattern: /\bgetSplitPrices\(|\/api\/split\/prices/, use: "useSplitQuestions" },
  "one market": { pattern: /["'`]\/api\/pm\/markets\/\$\{[^}]*\}["'`]/, use: "useMarket" },
  "market history": { pattern: /\/api\/pm\/markets\/\$\{[^}]*\}\/history/, use: "useMarketHistory" },
  "prediction positions": { pattern: /\breadWalletHoldings\(/, use: "useWalletHoldings" },
  "one position": { pattern: /\breadPmPosition\(/, use: "pmPositionRead" },
  "the wallet's Cards": { pattern: /\bloadYours\(/, use: "yoursRead" },
  "a wallet's Loans": { pattern: /\bfetchPlayerLoans\(/, use: "loansRead" },
  "a wallet's held Cards": { pattern: /\bfetchOwnedCards\(/, use: "ownedCardsRead" },
  "a Card's record": { pattern: /\bfetchCardInfo\(|\bloadCardInfo\(/, use: "cardInfoRead" },
  "a Card's Collector Crypt record": { pattern: /\bfetchCardData\(/, use: "cardDataRead" },
  "a Card's Loan": { pattern: /\bfetchLoanForCard\(/, use: "cardLoanRead" },
  "buyback offers": {
    pattern: /\bfetchBuybacks?\(|\/api\/cc\/buyback\/available/,
    use: "buybackRead / buybacksRead",
  },
  "the wallet's sales": { pattern: /\bfetchSalesOnChain\(/, use: "salesRead" },
  "one split": { pattern: /\bgetSplit\(/, use: "useSplit" },
  "market list": { pattern: /fetch\(\s*["'`]\/api\/pm\/markets["'`]/, use: "useMarkets" },
  "World markets": { pattern: /\/api\/pm\/world/, use: "useMarkets with `world`" },
  purchases: { pattern: /\/api\/purchases\?/, use: "usePurchases" },
  "USDC balance": {
    pattern: /\busdcBalance\(/,
    use: "useUsdcBalance, or fetchQuery(usdcRead) for an action",
  },
  "SOL balance": { pattern: /\bsolBalance\(/, use: "useSol, or fetchQuery(solRead) for an action" },
  "loan limits": { pattern: /\breadLimits\(/, use: "loanLimitsRead / useLoanLimits" },
  "claim balance": { pattern: /\breadClaimBalance\(/, use: "useClaimBalance" },
  "a Card's checkout": { pattern: /\bgetCardOrigin\(|\/api\/checkout\/cards\//, use: "useRibbon" },
  "a token's ticker": {
    pattern: /\bgetTokenTicker\(|\/api\/tokens\/\$\{[^}]*\}\/ticker/,
    use: "tokenTickerRead",
  },
};

/** Where a read is defined, and what is not a screen: the server, and the fixtures' stand-in servers. */
const NOT_SCREENS = [
  "src/lib/data/",
  "src/server/",
  "src/app/api/",
  "src/lib/chain.ts",
  "src/lib/claimRead.ts",
  "src/lib/packSplit/reads.ts",
  "src/app/dev/fixtureFetch.ts",
  "src/app/dev/screens/[name]/fixtureReads.ts",
  "src/lib/pm/positionRead.ts",
  "src/lib/pm/walletHoldings.ts",
  "src/lib/loans.ts",
  "src/lib/cards.ts",
  "src/lib/cardData.ts",
  "src/lib/cardDataClient.ts",
  "src/lib/soldOnChain.ts",
];

/**
 * Reads outside the cache, each with its reason: an action that must read fresh, the Loan's own reader, the server.
 * A screen never gets an entry. The second test fails when a kept read is gone, so its entry is taken off.
 */
const KEPT: Record<string, string[]> = {
  // An action reads fresh what it decides on or signs: a seat's price and its split, the Borrow's offer and Card,
  // an Exit's Loan, the Card's record a rip waits for.
  "src/components/SeatTicket.tsx": ["split prices", "one split"],
  "src/lib/borrowSession/ports.ts": ["a Card's record", "buyback offers"],
  "src/lib/exits.ts": ["a Card's Loan"],
  "src/lib/ripDetails.ts": ["a Card's Collector Crypt record"],
  // The Terms page reads the limits on the server.
  "src/lib/loanTerms.ts": ["loan limits"],
};

const root = join(import.meta.dirname, "..");
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : [];
  });
}

const found = files(join(root, "src")).flatMap((path) => {
  const file = relative(root, path);
  if (NOT_SCREENS.some((p) => file.startsWith(p))) return [];
  const text = readFileSync(path, "utf8");
  return Object.entries(READS)
    .filter(([, { pattern }]) => pattern.test(text))
    .map(([read]) => ({ file, read }));
});

it("no screen fetches a read the cache owns: it asks the cache", () => {
  const added = found
    .filter(({ file, read }) => !KEPT[file]?.includes(read))
    .map(({ file, read }) => `${file} reads the ${read} itself: use ${READS[read]?.use} from src/lib/data`);
  expect(added).toEqual([]);
});

it("every kept read is still there, so a moved screen's entry is taken off the list", () => {
  const kept = Object.entries(KEPT).flatMap(([file, reads]) => reads.map((read) => `${file}: ${read}`));
  expect(kept.filter((k) => !found.some(({ file, read }) => `${file}: ${read}` === k))).toEqual([]);
});
