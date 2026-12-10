import { type CoinGeckoKeys, coinGeckoKeys } from "../coingecko";
import type { CgAnswer, CoinGeckoLine, Plan } from "./job";

const BASE: Record<Plan, { url: string; header: string; gapMs: number }> = {
  // The Analyst plan allows 500 requests a minute; the Demo plan 100 (ticket 176 kept under both).
  pro: { url: "https://pro-api.coingecko.com/api/v3", header: "x-cg-pro-api-key", gapMs: 135 },
  demo: { url: "https://api.coingecko.com/api/v3", header: "x-cg-demo-api-key", gapMs: 700 },
};
const TIMEOUT_MS = 15_000;
const TRIES = 4;

/**
 * The job's line to CoinGecko: the Analyst key when there is one, else the Demo key, paced under the plan's limit. A
 * read the Analyst key is refused (its access ends 2026-12-31) is asked again with the Demo key; the megafilter is not
 * on the Demo plan, so its refusal stands. A busy or failing answer is asked again after a pause.
 */
export function coinGeckoLine(
  keys: CoinGeckoKeys = coinGeckoKeys(process.env),
  fetchFn: typeof fetch = fetch,
): CoinGeckoLine & { requests: Record<Plan, number> } {
  const plan: Plan | undefined = keys.pro ? "pro" : keys.demo ? "demo" : undefined;
  if (!plan) throw new Error("COINGECKO_PRO_API_KEY or COINGECKO_DEMO_API_KEY is required");
  const requests: Record<Plan, number> = { pro: 0, demo: 0 };
  const next: Record<Plan, number> = { pro: 0, demo: 0 };

  async function send(p: Plan, path: string): Promise<CgAnswer> {
    const base = BASE[p];
    for (let attempt = 1; ; attempt++) {
      const wait = Math.max(0, next[p] - Date.now());
      next[p] = Math.max(next[p], Date.now()) + base.gapMs;
      await new Promise((done) => setTimeout(done, wait));
      requests[p]++;
      let answer: CgAnswer;
      try {
        const res = await fetchFn(`${base.url}${path}`, {
          headers: { [base.header]: keys[p] as string },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        answer = { status: res.status, body: res.ok ? await res.json() : undefined };
      } catch {
        answer = { status: 0, body: undefined };
      }
      const retry = answer.status === 0 || answer.status === 429 || answer.status >= 500;
      if (!retry || attempt === TRIES) return answer;
      await new Promise((done) => setTimeout(done, 2_000 * attempt));
    }
  }

  return {
    plan,
    requests,
    async ask(path) {
      const answer = await send(plan, path);
      const refused = answer.status === 401 || answer.status === 403;
      if (plan === "pro" && refused && keys.demo && !path.startsWith("/onchain/pools/megafilter"))
        return send("demo", path);
      return answer;
    },
  };
}
