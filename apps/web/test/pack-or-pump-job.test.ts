import { describe, expect, it } from "vitest";
import {
  type CgAnswer,
  type CgAsk,
  emptyRecord,
  type Plan,
  type Recording,
  runRound,
} from "@/server/packOrPump/job";
import type { Launch } from "@/server/packOrPump/rule";
import recorded from "./fixtures/coingecko/pack-or-pump/answers.json";
import chosen from "./fixtures/coingecko/pack-or-pump/chosen-coins.json";

const answers = recorded.answers as unknown as { [key: string]: CgAnswer };
const RECORDED_AT = Math.floor(Date.parse(recorded.recordedAt) / 1000);

/** A multi read answers each address asked for from every recorded multi read of its kind. */
function multi(path: string): CgAnswer | undefined {
  const match = /\/(tokens|pools)\/multi\/(.+)$/.exec(path);
  if (!match) return undefined;
  const [, kind, list] = match;
  const wanted = (list as string).split(",");
  const known = Object.entries(answers)
    .filter(([key]) => key.includes(`/${kind}/multi/`))
    .flatMap(([, a]) => (a.body as { data: { attributes: { address: string } }[] }).data);
  const data = wanted.map((address) => {
    const hit = known.find((d) => d.attributes.address === address);
    if (!hit) throw new Error(`nothing recorded for ${kind} ${address}`);
    return hit;
  });
  return { status: 200, body: { data } };
}

/**
 * CoinGecko as it answered on 2026-12-10 (recorded by ticket 178), for a key of the given plan. The Demo key was
 * refused the megafilter (401). A page of launches nobody recorded answers empty, as an hour with no launches does;
 * any other read nobody recorded fails the test.
 */
function recordedCoinGecko(plan: Plan) {
  const asked: string[] = [];
  const ask: CgAsk = async (path) => {
    asked.push(path);
    const megafilter = path.startsWith("/onchain/pools/megafilter");
    if (megafilter && plan === "demo") return { status: 401, body: answers[`demo ${path}`]?.body };
    const hit =
      multi(path) ?? answers[`${plan} ${path}`] ?? answers[`demo ${path}`] ?? answers[`pro ${path}`];
    if (hit) return hit;
    if (megafilter || path.includes("/new_pools?")) return { status: 200, body: { data: [], included: [] } };
    throw new Error(`nothing recorded for ${path}`);
  };
  return { ask, asked, plan };
}

const chosenLaunches: Launch[] = chosen.map((c) => ({
  pool: c.pool,
  token: c.token,
  dex: c.dex,
  origin: c.dex === "pump-fun" ? "launchpad" : "dex",
  symbol: c.name.split(" / ")[0] as string,
  name: c.name,
  launchSec: c.launchSec,
}));

function waiting(launches: Launch[]): Recording {
  const record = emptyRecord();
  for (const launch of launches) record.coins[launch.token] = { launch, source: "poll", step: "candidate" };
  return record;
}

function measuredCoins(source: "poll" | "sample", count: number, ratio: number): Recording["coins"] {
  const coins: Recording["coins"] = {};
  for (let i = 0; i < count; i++) {
    const launch: Launch = {
      pool: `${source}-pool-${i}`,
      token: `${source}-token-${i}`,
      dex: "pump-fun",
      origin: "launchpad",
      symbol: `${source.toUpperCase()}${i}`,
      name: `${source} ${i}`,
      launchSec: RECORDED_AT - 4 * 24 * 3600 + i * 60,
    };
    coins[launch.token] = {
      launch,
      source,
      step: "done",
      result: {
        ...launch,
        kind: "measured",
        ratio,
        vanished: false,
        staleHours: 0,
        launchVolumeUsd: 20_000,
        path: [1, ratio],
      },
    };
  }
  return coins;
}

const down: CgAsk = async () => ({ status: 503, body: undefined });

describe("a round of the Pack or Pump job, on CoinGecko's recorded answers", () => {
  it("measures each recorded coin once its 72 hours are up, by the rule (expected values worked from the recordings)", async () => {
    const cg = recordedCoinGecko("demo");
    const { record } = await runRound({ cg, nowSec: RECORDED_AT, record: waiting(chosenLaunches) });
    const result = (pool: string) => {
      const coin = Object.values(record.coins).find((c) => c.launch.pool.startsWith(pool));
      const r = coin?.result;
      if (!r) return coin?.step;
      return r.kind === "measured" ? (r.vanished ? "vanished" : Number(r.ratio.toFixed(6))) : r.reason;
    };
    expect(result("5UeQzP")).toBe("vanished");
    expect(result("ArFej9")).toBe(0.921417);
    expect(result("9KXzLG")).toBe(0.256743); // graduated: priced from its PumpSwap pool
    expect(result("EtHcai")).toBe(0.865202);
    expect(result("3kB5VY")).toBe("vanished");
    expect(result("E8SyEw")).toBe("vanished");
    expect(result("8JqD2s")).toBe("vanished");
    expect(result("8hMamA")).toBe(2.01576);
    expect(result("54DNga")).toBe(0.926165);
    expect(result("9rMSay")).toBe(0.961037);
    expect(result("2oEHB3")).toBe("under the floor");
    expect(result("6FVhds")).toBe("under the floor");
    expect(result("3b1hqs")).toBe("no trade in its launch hour");
  });

  it("on the Demo plan, records the newest pools and keeps those that traded $10,000 once their launch hour is over", async () => {
    const cg = recordedCoinGecko("demo");
    const first = await runRound({ cg, nowSec: RECORDED_AT, record: emptyRecord() });
    expect(Object.keys(first.record.coins)).toHaveLength(20);
    expect(first.board.plan).toBe("demo");
    expect(cg.asked.some((p) => p.includes("/new_pools?page=1"))).toBe(true);

    const hourLater = await runRound({ cg, nowSec: RECORDED_AT + 3600, record: first.record });
    const steps = Object.values(hourLater.record.coins).map((c) => [
      c.launch.symbol,
      c.result?.kind === "left out" ? c.result.reason : c.step,
    ]);
    // From the recording: LMEOW and RI traded at least $10,000 in their first hours; the other 18 did not.
    expect(steps.filter(([, s]) => s === "candidate").map(([n]) => n)).toEqual(["LMEOW", "RI"]);
    expect(steps.filter(([, s]) => s === "under the floor")).toHaveLength(18);
  });

  it("on the Demo plan, polls the newest pools once every four hours, at a minute drawn at random in each four hours", async () => {
    const cg = recordedCoinGecko("demo");
    const first = await runRound({ cg, nowSec: RECORDED_AT, record: emptyRecord(), random: () => 0.5 });
    const polls = () => cg.asked.filter((p) => p.includes("/new_pools?page=1")).length;
    const slot = Math.floor(RECORDED_AT / (4 * 3600)) * 4 * 3600;
    const due = slot + 4 * 3600 + 2 * 3600;
    expect(first.record.nextPollSec).toBe(due);
    await runRound({ cg, nowSec: due - 60, record: first.record });
    expect(polls()).toBe(1);
    await runRound({ cg, nowSec: due, record: first.record });
    expect(polls()).toBe(2);
  });

  it("on the Analyst plan, samples each hour of launches 73 hours old and more, and measures them at once", async () => {
    const cg = recordedCoinGecko("pro");
    const { record, board } = await runRound({ cg, nowSec: RECORDED_AT, record: emptyRecord() });
    expect(board.plan).toBe("analyst");
    const sampled = Object.values(record.coins).filter((c) => c.source === "sample");
    // 20 pools in the recorded hour, of 18 tokens: Smug opened three pools, one coin, at its first pool.
    expect(sampled).toHaveLength(18);
    const outcomes = sampled.map((c) => (c.result?.kind === "measured" ? c.launch.symbol : c.result?.reason));
    expect(outcomes.filter((o) => o === "under the floor")).toHaveLength(16);
    expect(outcomes).toContain("RUM");
    expect(
      record.coins[sampled.find((c) => c.launch.symbol === "Smug")?.launch.token ?? ""]?.launch.pool,
    ).toMatch(/^GUPt5c/);
  });

  it("keeps a coin waiting when CoinGecko cannot be read, and measures it in a later round", async () => {
    const { record } = await runRound({
      cg: { ask: down, plan: "demo" },
      nowSec: RECORDED_AT,
      record: waiting(chosenLaunches.slice(0, 2)),
    });
    expect(Object.values(record.coins).map((c) => c.step)).toEqual(["candidate", "candidate"]);
    const later = await runRound({ cg: recordedCoinGecko("demo"), nowSec: RECORDED_AT, record });
    const waited = chosenLaunches.slice(0, 2).map((l) => later.record.coins[l.token]?.result?.kind);
    expect(waited).toEqual(["measured", "measured"]);
  });

  it("dates the board at CoinGecko's last answer, so a day without one shows as stale", async () => {
    const first = await runRound({
      cg: recordedCoinGecko("demo"),
      nowSec: RECORDED_AT,
      record: emptyRecord(),
    });
    expect(first.board.computedAtSec).toBe(RECORDED_AT);
    const dayLater = await runRound({
      cg: { ask: down, plan: "demo" },
      nowSec: RECORDED_AT + 30 * 3600,
      record: first.record,
    });
    expect(dayLater.board.computedAtSec).toBe(RECORDED_AT);
  });

  it("keeps a coin waiting when CoinGecko leaves its token out, rather than count it as gone", async () => {
    const cg = recordedCoinGecko("demo");
    const ask: CgAsk = async (path) =>
      path.includes("/tokens/multi/") ? { status: 200, body: { data: [] } } : cg.ask(path);
    const { record } = await runRound({
      cg: { ask, plan: "demo" },
      nowSec: RECORDED_AT,
      record: waiting(chosenLaunches.slice(0, 2)),
    });
    expect(chosenLaunches.slice(0, 2).map((l) => record.coins[l.token]?.step)).toEqual([
      "candidate",
      "candidate",
    ]);
  });

  it("draws the board from the recorder's own polls once it holds 100 coins of the window, and from the sample until then", async () => {
    const early: Recording = {
      ...emptyRecord(),
      heardSec: RECORDED_AT,
      coins: { ...measuredCoins("sample", 120, 0.2), ...measuredCoins("poll", 99, 1.5) },
    };
    const before = await runRound({ cg: { ask: down, plan: "pro" }, nowSec: RECORDED_AT, record: early });
    expect([before.board.source, before.board.coin.coins, before.board.coin.typical]).toEqual([
      "sample",
      120,
      0.2,
    ]);

    const enough: Recording = { ...early, coins: { ...early.coins, ...measuredCoins("poll", 100, 1.5) } };
    const after = await runRound({ cg: { ask: down, plan: "pro" }, nowSec: RECORDED_AT, record: enough });
    expect([after.board.source, after.board.coin.coins, after.board.coin.typical]).toEqual([
      "recorder",
      100,
      1.5,
    ]);
  });

  it("notes when the Analyst key was refused, so later rounds start on the Demo plan's pace", async () => {
    const cg = recordedCoinGecko("demo");
    const line = { ask: cg.ask, plan: "pro" as Plan };
    const refusing: CgAsk = async (path) => {
      line.plan = "demo";
      return cg.ask(path);
    };
    const { record } = await runRound({
      cg: {
        get plan() {
          return line.plan;
        },
        ask: refusing,
      },
      nowSec: RECORDED_AT,
      record: emptyRecord(),
    });
    expect(record.analystRefusedSec).toBe(RECORDED_AT);
  });
});
