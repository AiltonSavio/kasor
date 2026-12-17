import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CoreVerdict } from "../src/lib/coreShare";
import { candidates, parseMachines } from "../src/lib/packs";
import type { StockValues } from "../src/server/packSplit/pricing";
import { createStockKeeper } from "../src/server/packSplit/stockKeeper";
import {
  completePacks,
  currentPacks,
  evaluatePacks,
  forgetPackList,
  forgetProbes,
  listPacks as listPacksFor,
  markEmpty,
  openPacks,
  packsForPurchase,
  probeMachine,
} from "../src/server/packs";
import { readStoredProbes, recordStoredProbe, type SharedProbes } from "../src/server/probeStore";
import machines from "./fixtures/machines-devnet-2026-11-22.json";
import { ownMachineAnswer } from "./helpers/ownMachines";

type Options = Parameters<typeof listPacksFor>[0];
const free = { acquire: async () => undefined };
const listPacks = async (options: Options = {}) => {
  const pending: Promise<unknown>[] = [];
  const all = {
    isCoreMachine: async () => true,
    limiter: free,
    background: (w: Promise<unknown>) => void pending.push(w),
    ...options,
  };
  await listPacksFor(all);
  await Promise.all(pending);
  return listPacksFor(all);
};

function fakeCc(emptyCodes: Set<string>, machineList: unknown = machines) {
  const probed: string[] = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    if (String(url).endsWith("/api/machines"))
      return new Response(JSON.stringify(machineList), { status: 200 });
    const { packType } = JSON.parse(String(init?.body)) as { packType: string };
    probed.push(packType);
    return emptyCodes.has(packType)
      ? new Response(JSON.stringify({ error: "Internal server error", details: "Machine is empty" }), {
          status: 500,
        })
      : new Response(JSON.stringify({ memo: `cc-${packType}`, transaction: "AAAA" }), { status: 200 });
  }) as unknown as typeof fetch;
  return { fetchFn, probed };
}

beforeEach(() => forgetProbes());

describe("listPacks", () => {
  it("offers every confirmed machine, by category then price, at every price, with its category", async () => {
    const cc = fakeCc(new Set(["pokemon_250", "onepiece_250"]));
    const packs = await listPacks({ fetchFn: cc.fetchFn, now: () => 1_000_000_000 });
    const codes = packs.map((p) => p.code);
    expect(codes).not.toContain("pokemon_250");
    expect(codes).not.toContain("onepiece_250");
    expect(codes).toEqual(
      expect.arrayContaining(["onepiece_50", "eionepiece_50", "eibaseball_50", "eionepiece_2500"]),
    );
    const keys = packs.map((p) => [p.category.order, p.price] as const);
    expect(keys).toEqual([...keys].sort((a, b) => a[0] - b[0] || a[1] - b[1]));
    expect(new Set(packs.map((p) => p.category.id))).toEqual(
      new Set(["pokemon", "onepiece", "riftbound", "baseball", "football", "basketball"]),
    );
    expect(new Set(cc.probed).size).toBe(cc.probed.length);
  });

  it("never asks again about a machine known to rip; asks again about one found empty after six hours", async () => {
    const cc = fakeCc(new Set(["eibaseball_50"]));
    await listPacks({ fetchFn: cc.fetchFn, now: () => 2_000_000_000 });
    const first = cc.probed.length;
    await listPacks({ fetchFn: cc.fetchFn, now: () => 2_000_000_000 + 30 * 86_400_000 });
    expect(cc.probed.slice(first)).toEqual(["eibaseball_50"]);
  });

  it("leaves out a machine reported empty at rip time, until the short cache runs out", async () => {
    const cc = fakeCc(new Set());
    const t = 3_000_000_000;
    const before = await listPacks({ fetchFn: cc.fetchFn, now: () => t });
    const code = before.find((p) => p.price === 50)?.code as string;
    markEmpty(code, t + 1000);
    const after = await listPacks({ fetchFn: cc.fetchFn, now: () => t + 2000 });
    expect(after.find((p) => p.price === 50)?.code).not.toBe(code);
  });
});

describe("probeMachine", () => {
  it("says true for a transaction, false for empty, low or off, and unknown for anything else", async () => {
    const answer = (status: number, body: unknown) =>
      (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
    expect(await probeMachine("x", answer(200, { memo: "cc-1", transaction: "AAAA" }), free)).toBe(true);
    expect(await probeMachine("x", answer(500, { details: "Machine is empty" }), free)).toBe(false);
    expect(await probeMachine("x", answer(500, { details: "Machine is off" }), free)).toBe(false);
    expect(await probeMachine("x", answer(429, { error: "Too many requests" }), free)).toBeUndefined();
    expect(
      await probeMachine(
        "x",
        (async () => {
          throw new Error("offline");
        }) as unknown as typeof fetch,
        free,
      ),
    ).toBeUndefined();
  });
});

/** The vault on mainnet: its public house list (which mainnet must never sell from) and our keyed list. */
function fakeVault(ours: unknown[]) {
  const asked: { path: string; key: string | null }[] = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    asked.push({ path, key: new Headers(init?.headers).get("x-api-key") });
    if (path === "/api/v1/machines") return Response.json({ machines: ours });
    if (path === "/api/machines") return Response.json(machines);
    if (path === "/api/status") return Response.json({ gachas: [] });
    return Response.json({ error: "not faked" }, { status: 500 });
  }) as unknown as typeof fetch;
  return { fetchFn, asked };
}

describe("listPacks on mainnet: Kasor's own machines only", () => {
  beforeEach(() => {
    vi.stubEnv("CC_PARTNER_KEY", "test-partner-key");
    return () => vi.unstubAllEnvs();
  });
  const mainnet = (vault: ReturnType<typeof fakeVault>, now = 5_000_000_000) =>
    listPacks({ fetchFn: vault.fetchFn, now: () => now, network: "mainnet" });

  it("lists our machines with their own value and odds, read with our key, and no vault machine", async () => {
    const vault = fakeVault([
      ownMachineAnswer("yu07w_vortex_25", 25, {
        odds: { common: 0.7, uncommon: 0.25, rare: 0.04, epic: 0.01 },
      }),
      ownMachineAnswer("yu07w_amber_50", 50),
    ]);
    const packs = await mainnet(vault);
    expect(packs.map((p) => [p.code, p.name, p.category.id, p.price])).toEqual([
      ["yu07w_vortex_25", "Pokémon Meadow", "pokemon", 25],
      ["yu07w_amber_50", "Pokémon Storm Peak", "pokemon", 50],
    ]);
    const vortex = packs[0];
    expect(vortex?.ev).toBe(24.5);
    expect(vortex?.buybackPct).toBe(90);
    expect(vortex?.tiers.map((t) => [t.key, t.odds, t.stock])).toEqual([
      ["common", 0.7, 1845],
      ["uncommon", 0.25, 5015],
      ["rare", 0.04, 3252],
      ["epic", 0.01, 1944],
    ]);
    expect(vault.asked.filter((a) => a.path === "/api/v1/machines").every((a) => a.key)).toBe(true);
    expect(vault.asked.map((a) => a.path)).not.toContain("/api/machines");
  });

  it("offers no machine that is off, cannot sell, archived, out of Cards or not ours, and still offers the rest", async () => {
    const vault = fakeVault([
      ownMachineAnswer("yu07w_vortex_25", 25),
      ownMachineAnswer("yu07w_amber_50", 50, { enabled: false, sells: false, blockedCode: "MACHINE_OFF" }),
      ownMachineAnswer("yu07w_delta_100", 100, { low: true, sells: false, blockedCode: "MACHINE_LOW" }),
      ownMachineAnswer("yu07w_willow_250", 250, {
        stock: { common: 0, uncommon: 0, rare: 0, epic: 0 },
        odds: null,
        sells: false,
        blockedCode: "OFF_BALANCE",
      }),
      ownMachineAnswer("yu07w_quartz_500", 500, { stock: { common: 61, uncommon: 41, rare: 0, epic: 40 } }),
      ownMachineAnswer("yu07w_amber_25", 25),
      { code: "yu07w_dune_50", price: "fifty" },
    ]);
    const packs = await mainnet(vault);
    expect(packs.map((p) => p.code)).toEqual(["yu07w_vortex_25"]);
  });

  it("offers no machine the sale cannot serve: no buyback, or more than one Card a Pack", async () => {
    const vault = fakeVault([
      ownMachineAnswer("yu07w_vortex_25", 25),
      ownMachineAnswer("yu07w_amber_50", 50, { instantBuyback: 0 }),
      ownMachineAnswer("yu07w_delta_100", 100, { contains: 2 }),
      ownMachineAnswer("yu07w_comet_250", 250, {
        odds: { common: 0.7, uncommon: 0.2, rare: 0.04, epic: 0.01, bonus: 0.05 },
      }),
    ]);
    expect((await mainnet(vault)).map((p) => p.code)).toEqual(["yu07w_vortex_25"]);
  });

  it("never sends a pack request: it decides by the machine's own state", async () => {
    const vault = fakeVault([ownMachineAnswer("yu07w_vortex_25", 25)]);
    await mainnet(vault);
    expect(vault.asked.map((a) => a.path)).not.toContain("/api/generatePack");
  });

  it("drops a machine a rip found empty, then offers it again once the short memory has run out", async () => {
    const vault = fakeVault([
      ownMachineAnswer("yu07w_vortex_25", 25),
      ownMachineAnswer("yu07w_amber_50", 50),
    ]);
    const t = 6_000_000_000;
    markEmpty("yu07w_vortex_25", t + 100);
    expect((await mainnet(vault, t + 1000)).map((p) => p.code)).toEqual(["yu07w_amber_50"]);
    expect((await mainnet(vault, t + 6 * 3_600_000 + 1000)).map((p) => p.code)).toContain("yu07w_vortex_25");
  });

  it("fails the list, rather than offering anything else, when the vault refuses our key", async () => {
    const fetchFn = (async () =>
      Response.json(
        { error: "Missing or invalid API key", code: "UNAUTHORIZED" },
        { status: 401 },
      )) as unknown as typeof fetch;
    await expect(
      evaluatePacks({
        fetchFn,
        now: () => 7_000_000_000,
        network: "mainnet",
        isCoreMachine: async () => true,
      }),
    ).rejects.toThrow(/401/);
  });

  it("devnet still probes the vault's machines", async () => {
    const cc = fakeCc(new Set());
    await listPacks({ fetchFn: cc.fetchFn, now: () => 7_000_000_000, network: "devnet" });
    expect(cc.probed.length).toBeGreaterThan(0);
  });
});

describe("listPacks offers only machines whose cards are Core", () => {
  it("drops a machine with a non-Core card and keeps the rest", async () => {
    const cc = fakeCc(new Set());
    const before = await listPacks({ fetchFn: cc.fetchFn, now: () => 11_000_000_000 });
    const dropped = before.find((p) => p.price === 100)?.code;
    expect(dropped).toBeTruthy();
    const after = await listPacks({
      fetchFn: cc.fetchFn,
      limiter: free,
      now: () => 11_000_000_000 + 30 * 60_000,
      isCoreMachine: async (code) => code !== dropped,
    });
    expect(after.map((p) => p.code)).toEqual(before.map((p) => p.code).filter((c) => c !== dropped));
  });

  it("offers nothing when no candidate is Core, or can be read", async () => {
    const cc = fakeCc(new Set());
    const packs = await listPacks({
      fetchFn: cc.fetchFn,
      limiter: free,
      now: () => 12_000_000_000,
      isCoreMachine: async () => false,
    });
    expect(packs).toEqual([]);
  });

  it("does not probe a machine it already dropped for its cards", async () => {
    const cc = fakeCc(new Set());
    await listPacks({
      fetchFn: cc.fetchFn,
      limiter: free,
      now: () => 13_000_000_000,
      isCoreMachine: async (code) => code !== "onepiece_50",
    });
    expect(cc.probed).not.toContain("onepiece_50");
  });
});

describe("a machine whose Core check could not be read", () => {
  it("is not offered, and the evaluation says it is incomplete", async () => {
    const cc = fakeCc(new Set());
    const result = await evaluatePacks({
      fetchFn: cc.fetchFn,
      limiter: free,
      now: () => 20_000_000_000,
      isCoreMachine: async (code) => (code === "eipokemon_100" ? undefined : true),
    });
    expect(result.complete).toBe(false);
    expect(result.packs.map((p) => p.code)).not.toContain("eipokemon_100");
  });
  it("is complete when every check was answered, even if some machines are not Core", async () => {
    const cc = fakeCc(new Set());
    const result = await evaluatePacks({
      fetchFn: cc.fetchFn,
      limiter: free,
      now: () => 21_000_000_000,
      isCoreMachine: async (code) => code !== "onepiece_50",
    });
    expect(result.complete).toBe(true);
  });
});

describe("currentPacks: never a partial row", () => {
  beforeEach(() => {
    forgetPackList();
    forgetProbes(
      Object.fromEntries(
        candidates(parseMachines(machines)).map((p) => [p.code, { rippable: true, at: 100_000_000_000 }]),
      ),
    );
  });
  const gate = () => {
    let release: () => void = () => undefined;
    const open = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { open, release };
  };

  it("on a cold start waits for the whole evaluation once", async () => {
    const cc = fakeCc(new Set());
    const g = gate();
    const slow = async () => {
      await g.open;
      return true;
    };
    const first = currentPacks({
      fetchFn: cc.fetchFn,
      limiter: free,
      now: () => 30_000_000_000,
      isCoreMachine: slow,
    });
    let settled = false;
    void first.then(() => {
      settled = true;
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(settled).toBe(false);
    g.release();
    const packs = await first;
    expect(packs.length).toBe((await listPacks({ fetchFn: cc.fetchFn, now: () => 30_000_000_000 })).length);
  });

  it("answers from the last good list when a later check fails, and refreshes in the background", async () => {
    const cc = fakeCc(new Set());
    const t = 31_000_000_000;
    const good = await currentPacks({
      fetchFn: cc.fetchFn,
      limiter: free,
      now: () => t,
      isCoreMachine: async () => true,
    });
    expect(good.length).toBeGreaterThan(2);
    const during = await currentPacks({
      fetchFn: cc.fetchFn,
      limiter: free,
      now: () => t + 5 * 60_000,
      isCoreMachine: async () => undefined,
    });
    expect(during.map((p) => p.code)).toEqual(good.map((p) => p.code));
  });

  it("never stores an incomplete evaluation as the good list", async () => {
    const cc = fakeCc(new Set());
    const t = 32_000_000_000;
    const partial = await currentPacks({
      fetchFn: cc.fetchFn,
      limiter: free,
      now: () => t,
      isCoreMachine: async (code) => (code.endsWith("_100") ? undefined : true),
    });
    const next = await currentPacks({
      fetchFn: cc.fetchFn,
      limiter: free,
      now: () => t + 1000,
      isCoreMachine: async () => true,
    });
    expect(next.length).toBeGreaterThan(partial.length);
  });

  it("completePacks refuses an incomplete evaluation, so a shared cache never keeps a shrunk row (ticket 59)", async () => {
    const cc = fakeCc(new Set());
    const t = 34_000_000_000;
    await expect(
      completePacks({
        fetchFn: cc.fetchFn,
        limiter: free,
        now: () => t,
        isCoreMachine: async (code) => (code.endsWith("_100") ? undefined : true),
      }),
    ).rejects.toThrow(/incomplete/);
    const whole = await completePacks({
      fetchFn: cc.fetchFn,
      limiter: free,
      now: () => t + 1000,
      isCoreMachine: async () => true,
    });
    expect(whole.length).toBeGreaterThan(2);
  });

  it("drops a machine a rip found empty from the list at once", async () => {
    const cc = fakeCc(new Set());
    const t = 33_000_000_000;
    const before = await currentPacks({
      fetchFn: cc.fetchFn,
      limiter: free,
      now: () => t,
      isCoreMachine: async () => true,
    });
    const victim = before[0]?.code ?? "";
    markEmpty(victim, t + 1000);
    const after = await currentPacks({
      fetchFn: cc.fetchFn,
      limiter: free,
      now: () => t + 2000,
      isCoreMachine: async () => true,
    });
    expect(after.map((p) => p.code)).not.toContain(victim);
  });
});

describe("a cold evaluation checks a few machines at a time", () => {
  it("asks about several machines at once, never more than four", async () => {
    forgetPackList();
    const cc = fakeCc(new Set());
    let running = 0;
    let peak = 0;
    await evaluatePacks({
      fetchFn: cc.fetchFn,
      limiter: free,
      now: () => 13_000_000_000,
      coreVerdict: async () => {
        running++;
        peak = Math.max(peak, running);
        await new Promise((resolve) => setTimeout(resolve, 5));
        running--;
        return { shown: true, share: 1, method: "pulls" };
      },
    });
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(4);
  });
});

describe("the checked-in Core verdicts", () => {
  it("picks the verdict for whether the Attestor lends against pNFTs, and nothing for a machine it does not list", async () => {
    const { checkedInVerdict } = await import("../src/server/packCoreVerdicts");
    const table = {
      devnet: {
        eipokemon_50: {
          date: "2026-11-26",
          core: { shown: false, share: 0.8, method: "pulls" as const },
          pnft: { shown: true, share: 0.98, method: "pulls" as const },
        },
      },
      mainnet: {},
    };
    expect(checkedInVerdict("devnet", "eipokemon_50", false, table)?.shown).toBe(false);
    expect(checkedInVerdict("devnet", "eipokemon_50", true, table)?.share).toBe(0.98);
    expect(checkedInVerdict("devnet", "eiwidgets_50", true, table)).toBeUndefined();
    expect(checkedInVerdict("mainnet", "eipokemon_50", true, table)).toBeUndefined();
  });

  it("serves the observed compressed Pokémon pull without publishing 100% or losing the Mixed Pack estimate", async () => {
    const { checkedInVerdict } = await import("../src/server/packCoreVerdicts");
    const stocked = (await import("./fixtures/pack-core-machines-devnet.json")).default;
    const packs = await listPacks({
      fetchFn: fakeCc(new Set(), stocked).fetchFn,
      coreVerdict: async (pack) => checkedInVerdict("devnet", pack.code, true),
      now: () => 1,
    });
    const pokemon = packs.find((pack) => pack.code === "eipokemon_250");
    expect(pokemon).toMatchObject({ unsupportedObserved: true });
    expect(pokemon?.coreShare).toBeUndefined();
    expect(packs.find((pack) => pack.code === "eipokemon_25")?.coreShare).toBeCloseTo(0.9999, 6);
    expect(packs.find((pack) => pack.code === "eipokemon_25")?.coreShareFrom).toBe("odds");
  });

  it("passes a pulls verdict's flags through to the Pack", async () => {
    const stocked = (await import("./fixtures/pack-core-machines-devnet.json")).default;
    const verdicts: Record<string, CoreVerdict> = {
      eipokemon_250: { shown: true, share: 0.96, method: "pulls", compressedOnly: true },
      eipokemon_100: { shown: true, share: 0.9, method: "pulls", includesUnconfirmed: true },
    };
    const packs = await listPacks({
      fetchFn: fakeCc(new Set(), stocked).fetchFn,
      coreVerdict: async (pack) => verdicts[pack.code] ?? { shown: true, share: 1, method: "pulls" },
      now: () => 1,
    });
    const by = (code: string) => packs.find((p) => p.code === code);
    expect(by("eipokemon_250")).toMatchObject({
      coreShare: 0.96,
      coreShareFrom: "pulls",
      compressedOnly: true,
    });
    expect(by("eipokemon_250")?.includesUnconfirmed).toBeUndefined();
    expect(by("eipokemon_100")).toMatchObject({ coreShareFrom: "pulls", includesUnconfirmed: true });
    expect(by("eipokemon_100")?.compressedOnly).toBeUndefined();
  });

  it("lists every devnet machine the app could offer when it was written, so a cold start sends no Core check", async () => {
    const { checkedInVerdict } = await import("../src/server/packCoreVerdicts");
    const { candidates, parseMachines } = await import("../src/lib/packs");
    const today = (await import("./fixtures/pack-core-machines-devnet.json")).default;
    const names = Object.fromEntries(
      (today.machines as { code: string; name: string }[]).map((m) => [m.code, m.name]),
    );
    const missing = candidates(parseMachines(today), names).filter(
      (p) => checkedInVerdict("devnet", p.code, false) === undefined,
    );
    expect(missing.map((p) => p.code)).toEqual([]);
  });
});

describe("the probes share Collector Crypt's limit with every other read", () => {
  it("asks the limiter before each probe", async () => {
    forgetPackList();
    const cc = fakeCc(new Set());
    let asked = 0;
    const pending: Promise<unknown>[] = [];
    await evaluatePacks({
      fetchFn: cc.fetchFn,
      now: () => 40_000_000_000,
      isCoreMachine: async () => true,
      limiter: {
        acquire: async () => {
          asked++;
        },
      },
      background: (w) => void pending.push(w),
    });
    await Promise.all(pending);
    expect(asked).toBe(cc.probed.length);
    expect(asked).toBeGreaterThan(20);
  });

  it("a probe that could not be asked (refused, offline) keeps the last known answer, and hides a machine never known", async () => {
    forgetProbes({ eionepiece_25: { rippable: true, at: 40_000_000_000 } });
    const machinesOnly = (async (url: string) =>
      String(url).endsWith("/api/machines")
        ? new Response(JSON.stringify(machines), { status: 200 })
        : new Response(JSON.stringify({ error: "Too many requests" }), {
            status: 429,
          })) as unknown as typeof fetch;
    const codes = (await listPacks({ fetchFn: machinesOnly, now: () => 41_000_000_000 })).map((p) => p.code);
    expect(codes).toContain("eionepiece_25");
    expect(codes).not.toContain("eibaseball_100");
  });
});

describe("the list never waits for a probe (phone test 2026-11-26, defect 5)", () => {
  it("a cold list answers at once from the last known answers, while the probes wait for their limit", async () => {
    forgetPackList();
    forgetProbes({
      eionepiece_25: { rippable: true, at: 41_000_000_000 },
      eidragonball_50: { rippable: false, at: 41_000_000_000 },
    });
    const cc = fakeCc(new Set());
    const never = { acquire: () => new Promise<void>(() => undefined) };
    const result = await evaluatePacks({
      fetchFn: cc.fetchFn,
      now: () => 42_000_000_000,
      isCoreMachine: async () => true,
      limiter: never,
    });
    const codes = result.packs.map((p) => p.code);
    expect(codes).toContain("eionepiece_25");
    expect(codes).not.toContain("eibaseball_50");
    expect(cc.probed).toEqual([]);
  });

  it("a machine never probed shows once its first probe passes, and one switched off never shows", async () => {
    forgetPackList();
    const cc = fakeCc(new Set(["eibaseball_50"]));
    const packs = await listPacks({ fetchFn: cc.fetchFn, now: () => 44_000_000_000 });
    expect(packs.map((p) => p.code)).toContain("eibaseball_100");
    expect(packs.map((p) => p.code)).not.toContain("eibaseball_50");
  });

  it("a probe that finds a machine empty drops it from the list", async () => {
    forgetPackList();
    const cc = fakeCc(new Set(["eibaseball_50"]));
    const packs = await listPacks({ fetchFn: cc.fetchFn, now: () => 43_000_000_000 });
    expect(packs.map((p) => p.code)).not.toContain("eibaseball_50");
    expect(packs.map((p) => p.code)).toContain("eibaseball_100");
  });

  it("probes have their own budget, at most three an hour, apart from the card pages'", async () => {
    const { ccLimiter, PROBES_PER_HOUR, probeLimiter } = await import("../src/server/packCards");
    expect(probeLimiter).not.toBe(ccLimiter);
    expect(PROBES_PER_HOUR).toBeLessThanOrEqual(3);
  });

  it("the card pages' budget is set from what Collector Crypt served, not a guess (ticket 163)", async () => {
    const { PAGE_BUDGET } = await import("../src/server/packCards");
    // 2026-12-05: 300 reads of getNfts and getAllWinners in one minute from one address, none refused, on the devnet
    // host and on the mainnet one (all 300 uncached there); the docs name no limit for them. The budget for ten
    // minutes stays a tenth of that minute's rate.
    expect(PAGE_BUDGET).toBeLessThanOrEqual(300);
    // Both views of each of the 50 devnet machines, read again twice in ten minutes (kept five minutes each).
    expect(PAGE_BUDGET).toBeGreaterThanOrEqual(2 * 50 * 2);
  });
});

describe("every probe asks from the one fixed address (2026-11-26)", () => {
  // A fresh address per probe got around Collector Crypt's guard ("Too many pending packs") and left an abandoned pending pack in
  // their system per successful probe. One fixed address, few probes, and the guard's answer means "unknown".
  it("sends the fixed PROBE_ADDRESS every time", async () => {
    const { PROBE_ADDRESS } = await import("../src/lib/config");
    const players: string[] = [];
    const fetchFn = (async (_url: string, init?: RequestInit) => {
      players.push(JSON.parse(String(init?.body)).playerAddress);
      return new Response(JSON.stringify({ details: "Machine is empty" }), { status: 500 });
    }) as unknown as typeof fetch;
    await probeMachine("pokemon_250", fetchFn, free);
    await probeMachine("onepiece_250", fetchFn, free);
    expect(players).toEqual([PROBE_ADDRESS, PROBE_ADDRESS]);
  });

  it("an answer about pending packs is unknown, not a verdict on the machine", async () => {
    const pending = (async () =>
      new Response(
        JSON.stringify({
          error: "Access denied",
          details: "Too many pending packs. Complete a purchase to continue.",
        }),
        { status: 403 },
      )) as unknown as typeof fetch;
    expect(await probeMachine("x", pending, free)).toBeUndefined();
  });
});

describe("probe answers shared by every instance (ticket 166)", () => {
  /** The `PackProbes` object's own rules over one store, as every instance of the Worker sees it. */
  const oneProbeStore = (): SharedProbes => {
    const kept = new Map<string, unknown>();
    const storage = {
      get: async <T>(key: string) => kept.get(key) as T | undefined,
      put: async (key: string, value: unknown) => void kept.set(key, value),
    };
    // One call at a time, as a Durable Object runs them.
    let last: Promise<unknown> = Promise.resolve();
    const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
      const next = last.then(work);
      last = next.catch(() => undefined);
      return next;
    };
    return {
      read: () => inTurn(() => readStoredProbes(storage)),
      record: (code, probe) => inTurn(() => recordStoredProbe(storage, code, probe)),
    };
  };
  const newInstance = () => {
    forgetProbes();
    forgetPackList();
  };

  it("a new instance does not probe a machine another instance already asked about", async () => {
    const ledger = oneProbeStore();
    const cc = fakeCc(new Set(["eibaseball_50"]));
    const now = () => 50_000_000_000;
    const first = await listPacks({ fetchFn: cc.fetchFn, now, probes: () => ledger });
    expect(cc.probed).toContain("eibaseball_50");
    const asked = cc.probed.length;
    newInstance();
    const second = await listPacks({ fetchFn: cc.fetchFn, now, probes: () => ledger });
    expect(cc.probed.slice(asked)).toEqual([]);
    expect(second.map((p) => p.code)).toEqual(first.map((p) => p.code));
    expect(second.map((p) => p.code)).not.toContain("eibaseball_50");
  });

  it("asks again about an empty machine six hours after any instance found it empty", async () => {
    const ledger = oneProbeStore();
    const cc = fakeCc(new Set(["eibaseball_50"]));
    await listPacks({ fetchFn: cc.fetchFn, now: () => 51_000_000_000, probes: () => ledger });
    const asked = cc.probed.length;
    newInstance();
    await listPacks({ fetchFn: cc.fetchFn, now: () => 51_000_000_000 + 6 * 3_600_000, probes: () => ledger });
    expect(cc.probed.slice(asked)).toEqual(["eibaseball_50"]);
  });

  it("keeps a visitor's report of an empty machine to the instance that heard it", async () => {
    const ledger = oneProbeStore();
    const cc = fakeCc(new Set());
    const now = () => 52_000_000_000;
    const before = await listPacks({ fetchFn: cc.fetchFn, now, probes: () => ledger });
    const code = before[0]?.code as string;
    markEmpty(code, now());
    newInstance();
    const elsewhere = await listPacks({ fetchFn: cc.fetchFn, now, probes: () => ledger });
    expect(elsewhere.map((p) => p.code)).toContain(code);
  });

  it("lists and probes as one instance would when the shared answers cannot be reached", async () => {
    const down: SharedProbes = {
      read: async () => {
        throw new Error("Durable Object reset");
      },
      record: async () => {
        throw new Error("Durable Object reset");
      },
    };
    const cc = fakeCc(new Set(["eibaseball_50"]));
    const packs = await listPacks({ fetchFn: cc.fetchFn, now: () => 53_000_000_000, probes: () => down });
    expect(cc.probed).toContain("eibaseball_50");
    expect(packs.map((p) => p.code)).toContain("eibaseball_100");
    expect(packs.map((p) => p.code)).not.toContain("eibaseball_50");
  });
});

describe("probe answers outlive a restart", () => {
  it("a server starts from the newest answer per machine, of the checked-in table and its own saved file", async () => {
    const { mergeProbes } = await import("../src/server/probeStore");
    const merged = mergeProbes(
      { a: { rippable: true, at: 10 }, b: { rippable: true, at: 10 } },
      { b: { rippable: false, at: 20 }, c: { rippable: true, at: 5 }, d: { nope: 1 } as never },
    );
    expect(Object.fromEntries(merged)).toEqual({
      a: { rippable: true, at: 10 },
      b: { rippable: false, at: 20 },
      c: { rippable: true, at: 5 },
    });
  });
});

describe("switched-off machines come from Collector Crypt's read-only status (2026-11-26)", () => {
  const status = {
    gachas: [
      { code: "eibaseball_50", status: "closed", isOpen: null },
      { code: "eibaseball_100", status: "open", isOpen: true },
    ],
  };
  const withStatus = (base: typeof fetch) =>
    (async (url: string, init?: RequestInit) =>
      String(url).endsWith("/api/status")
        ? new Response(JSON.stringify(status), { status: 200 })
        : base(url as never, init)) as unknown as typeof fetch;

  it("reads which machines are closed", async () => {
    const { readClosed } = await import("../src/server/packs");
    expect(await readClosed(withStatus(fetch))).toEqual(new Set(["eibaseball_50"]));
    expect(
      await readClosed((async () => new Response("no", { status: 500 })) as unknown as typeof fetch),
    ).toBeUndefined();
  });

  it("a closed machine is hidden and never probed, even when it was last known to rip", async () => {
    forgetPackList();
    forgetProbes({
      eibaseball_50: { rippable: true, at: 50_000_000_000 },
      eibaseball_100: { rippable: true, at: 50_000_000_000 },
    });
    const cc = fakeCc(new Set());
    const packs = await listPacks({ fetchFn: withStatus(cc.fetchFn), now: () => 50_000_000_001 });
    const codes = packs.map((p) => p.code);
    expect(codes).toContain("eibaseball_100");
    expect(codes).not.toContain("eibaseball_50");
    expect(cc.probed).not.toContain("eibaseball_50");
  });
});

describe("the server's list of open packs, for Pack Split and the purchase price check", () => {
  it("keeps a pack the lending list hides because this server cannot lend against its Cards", async () => {
    const codes = parseMachines(machines).map((p) => p.code);
    forgetPackList();
    forgetProbes(Object.fromEntries(codes.map((code) => [code, { rippable: true, at: 50_000_000_000 }])));
    const options = {
      fetchFn: fakeCc(new Set()).fetchFn,
      limiter: free,
      now: () => 50_000_000_000,
      coreVerdict: async (pack: { code: string }): Promise<CoreVerdict> =>
        pack.code === "eionepiece_25"
          ? { shown: false, share: 0.05, method: "odds" }
          : { shown: true, share: 1, method: "odds" },
    };
    expect((await currentPacks(options)).map((p) => p.code)).not.toContain("eionepiece_25");
    const open = (await openPacks(options)).map((p) => p.code);
    expect(open).toContain("eionepiece_25");
    expect(open).toEqual(expect.arrayContaining((await currentPacks(options)).map((p) => p.code)));
  });

  it("still leaves out a pack found empty", async () => {
    const codes = parseMachines(machines).map((p) => p.code);
    forgetPackList();
    forgetProbes(Object.fromEntries(codes.map((code) => [code, { rippable: true, at: 50_000_000_000 }])));
    markEmpty("eionepiece_25", 50_000_000_000);
    const open = await openPacks({
      fetchFn: fakeCc(new Set()).fetchFn,
      limiter: free,
      now: () => 50_000_000_000,
    });
    expect(open.map((p) => p.code)).not.toContain("eionepiece_25");
  });
});

describe("the list a purchase is held on", () => {
  const T = 50_000_000_000;
  function vault() {
    const state = { at: T, up: true, list: machines as unknown };
    const options = {
      fetchFn: (async (url: string, init?: RequestInit) => {
        if (String(url).endsWith("/api/machines") && !state.up) throw new Error("the vault is down");
        return fakeCc(new Set(), state.list).fetchFn(url, init);
      }) as unknown as typeof fetch,
      limiter: free,
      now: () => state.at,
    };
    const codes = parseMachines(machines).map((p) => p.code);
    forgetPackList();
    forgetProbes(Object.fromEntries(codes.map((code) => [code, { rippable: true, at: T }])));
    return { state, options };
  }
  const odds = (packs: { code: string; tiers: { odds: number }[] }[]) =>
    packs.find((p) => p.code === "eionepiece_25")?.tiers.map((t) => t.odds);

  it("is read from the vault again once its copy is two minutes old, so old odds are never held", async () => {
    const { state, options } = vault();
    const before = odds(await packsForPurchase(options));
    // The vault halves the pack's first tier, and nobody reads the list for an hour.
    const list = structuredClone(machines) as { machines: { code: string; odds: Record<string, number> }[] };
    const machine = list.machines.find((m) => m.code === "eionepiece_25");
    if (!machine) throw new Error("the fixture needs eionepiece_25");
    const [first] = Object.keys(machine.odds);
    machine.odds[first] /= 2;
    state.list = list;
    state.at = T + 3_600_000;
    const held = odds(await packsForPurchase(options));
    expect(held).not.toEqual(before);
    expect(held?.[0]).toBe((before?.[0] ?? 0) / 2);
  });

  it("sells nothing when its copy is two minutes old and the vault does not answer", async () => {
    const { state, options } = vault();
    await packsForPurchase(options);
    state.up = false;
    state.at = T + 119_000;
    expect((await packsForPurchase(options)).length).toBeGreaterThan(0);
    state.at = T + 120_000;
    await expect(packsForPurchase(options)).rejects.toThrow();
    // The screens still show the list they had.
    expect((await openPacks(options)).length).toBeGreaterThan(0);
    // That read's own refresh ends before the vault is back.
    await new Promise((resolve) => setTimeout(resolve, 10));
    state.up = true;
    expect((await packsForPurchase(options)).length).toBeGreaterThan(0);
  });
});

describe("a pack's name follows its whole stock", () => {
  const tiers = (common: Record<string, number>, epic: Record<string, number>): StockValues["tiers"] => [
    { n: Object.values(common).reduce((a, b) => a + b, 0), from: 600, meanCents: 80_000, categories: common },
    { n: 3, from: 1000, meanCents: 130_000, categories: { Pokemon: 3 } },
    { n: 1, from: 1600, meanCents: 500_000, categories: { Pokemon: 1 } },
    { n: Object.values(epic).reduce((a, b) => a + b, 0), from: 8000, meanCents: 2_000_000, categories: epic },
  ];
  // 0.75 x 83/100 + 0.2 + 0.04 + 0.01: 87% Pokémon, read when the pack held 100 Commons.
  const AT_87: StockValues = {
    date: "2026-11-26",
    tiers: tiers({ Pokemon: 83, "One Piece": 17 }, { Pokemon: 2 }),
  };
  // 0.75 + 0.2 + 0.04 + 0.01 x 1/2: 99.5% Pokémon, the pack as it now states its stock.
  const AT_99: StockValues = {
    date: "2026-12-06",
    tiers: tiers({ Pokemon: 8 }, { Pokemon: 1, "One Piece": 1 }),
  };

  it("a pack whose stock moves from 87% to 99% of its franchise changes from its Mixed name to its franchise name at the next stock read, with no file edited", async () => {
    const keeper = createStockKeeper({
      checkedIn: (code) => (code === "pokemon_1000" ? AT_87 : undefined),
      read: async () => AT_99,
      packs: async () => parseMachines(machines),
      now: () => 1_000_000_000,
      alert: () => undefined,
    });
    const cc = fakeCc(new Set());
    const volcano = async () =>
      (await listPacks({ fetchFn: cc.fetchFn, now: () => 1_000_000_000, stock: keeper })).find(
        (p) => p.code === "pokemon_1000",
      );

    expect((await volcano())?.name).toBe("Mixed Hoard");
    await keeper.idle();
    const after = await volcano();
    expect(after?.name).toBe("Pokémon Volcano");
    expect(after?.mix).toEqual([
      { id: "pokemon", label: "Pokémon", share: expect.closeTo(0.995, 9) },
      { id: "onepiece", label: "One Piece", share: expect.closeTo(0.005, 9) },
    ]);
  });

  it("asks the keeper to read a pack again when its reading has no franchise counts, so its name can follow its stock", async () => {
    // A reading that still describes the pack (its counts, edges and expected value as the pack states them), taken
    // before Cards were counted by franchise, and the same reading with the counts.
    const volcano = parseMachines(machines).find((p) => p.code === "pokemon_1000");
    if (!volcano?.ev) throw new Error("fixture");
    const meanCents = Math.round(volcano.ev * 100);
    const uncounted: StockValues = {
      date: "2026-12-05",
      tiers: volcano.tiers.map((t) => {
        if (t.stock === undefined) throw new Error("fixture");
        return { n: t.stock, from: t.from, meanCents };
      }),
    };
    const counted: StockValues = {
      ...uncounted,
      tiers: uncounted.tiers.map((t) => ({ ...t, categories: { Pokemon: t.n } })),
    };
    const asked = async (reading: StockValues) => {
      const codes: string[] = [];
      await listPacks({
        fetchFn: fakeCc(new Set()).fetchFn,
        now: () => 1_000_000_000,
        stock: {
          stock: (code) => (code === "pokemon_1000" ? reading : undefined),
          stale: (code) => void codes.push(code),
        },
      });
      return codes;
    };

    expect(await asked(counted)).not.toContain("pokemon_1000");
    expect(await asked(uncounted)).toContain("pokemon_1000");
  });
});

it("lists open mainnet Packs with an empty verdict file", async () => {
  forgetPackList();
  vi.stubEnv("CC_PARTNER_KEY", "test-partner-key");
  const { checkedInVerdict } = await import("../src/server/packCoreVerdicts");
  const table = { devnet: {}, mainnet: {} };
  const options = {
    network: "mainnet" as const,
    fetchFn: fakeVault([ownMachineAnswer("yu07w_vortex_25", 25), ownMachineAnswer("yu07w_amber_50", 50)])
      .fetchFn,
    coreVerdict: async (pack: { code: string }) => checkedInVerdict("mainnet", pack.code, false, table),
  };
  try {
    for (const list of [currentPacks, completePacks]) {
      expect((await list(options)).map((pack) => pack.code).sort()).toEqual([
        "yu07w_amber_50",
        "yu07w_vortex_25",
      ]);
    }
  } finally {
    forgetPackList();
    vi.unstubAllEnvs();
  }
});
