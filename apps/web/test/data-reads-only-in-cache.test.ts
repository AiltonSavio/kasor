import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, it } from "vitest";

// The reads the client data cache (`src/lib/data`) owns. A screen asks the cache for them; it never fetches them itself.
const READS: Record<string, { pattern: RegExp; use: string }> = {
  "pack list": { pattern: /\breadPacks\(|fetch\(\s*["'`]\/api\/packs["'`?]/, use: "usePackList" },
  "a pack's Cards and pulls": { pattern: /["'`]\/api\/packs\/\$\{/, use: "packPagesRead" },
  "filling splits": { pattern: /\bgetFillingSplits\(/, use: "useFillingSplits" },
  "split prices": { pattern: /\bgetSplitPrices\(|\/api\/split\/prices/, use: "useSplitQuestions" },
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
};

/** Where a read is defined, and what is not a screen: the server, and the home fixture's stand-in server. */
const NOT_SCREENS = [
  "src/lib/data/",
  "src/server/",
  "src/app/api/",
  "src/lib/chain.ts",
  "src/lib/claimRead.ts",
  "src/lib/packSplit/reads.ts",
  "src/lib/homeFixture.ts",
];

/**
 * Reads outside the cache, each with its reason. The Predictions, Your Cards and Card screens move to the cache with their
 * own reads; their entries go then, and the second test fails until they do. No entry is added.
 */
const KEPT: Record<string, string[]> = {
  // An action reads fresh: a seat's price is fixed when the Player borrows for it.
  "src/components/SeatTicket.tsx": ["split prices"],
  // The Loan's own reader keeps its reads, by design; it is to take its first values from the cache.
  "src/lib/loanModel/browserPorts.ts": ["USDC balance", "claim balance"],
  // The Terms page reads the limits on the server.
  "src/lib/loanTerms.ts": ["loan limits"],
  // The Predictions screens' own reads.
  "src/components/useWorldBets.ts": ["World markets"],
  "src/lib/pm/betFundingRead.ts": ["loan limits"],
  // The Your Cards and Card screens' own reads.
  "src/components/CardsScreen.tsx": ["claim balance"],
  "src/components/OwnedCard.tsx": ["loan limits"],
  "src/components/OwnedScreen.tsx": ["loan limits"],
  "src/components/RevealScreen.tsx": ["loan limits"],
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
