// A mainnet build must never fall back to a devnet endpoint, chain or mint. QA on 2026-11-27 built with
// NEXT_PUBLIC_NETWORK=mainnet and no RPC override: the RPC was public devnet, the wallet chain `solana:devnet`, and the
// devnet Config's 900-second Loan hid every market.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NETWORKS } from "../src/lib/config";

// the endpoints, chain and mint: the strings of the table (its Loan limits are numbers)
const devnetLiterals: string[] = Object.values(NETWORKS.devnet).flatMap((v) =>
  typeof v === "string" ? [v] : [],
);
const DEVNET_MARKERS = [/devnet/i, /\bdev-/, ...devnetLiterals.map((v) => new RegExp(v))];

const UPSTREAM = "https://rpc.example/?api-key=secret";

async function configFor(
  network: string | undefined,
  rpc: { upstream?: string; publicUrl?: string; browser?: boolean } = {},
) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_NETWORK", network);
  vi.stubEnv("NEXT_PUBLIC_RPC_URL", rpc.publicUrl);
  vi.stubEnv("RPC_UPSTREAM_URL", rpc.upstream);
  if (rpc.browser) vi.stubGlobal("window", {});
  return import("../src/lib/config");
}

async function nextConfigWith(env: Record<string, string | undefined>) {
  vi.resetModules();
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  return import("../next.config");
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("network defaults", () => {
  it("the mainnet entry names nothing of devnet", () => {
    for (const value of Object.values(NETWORKS.mainnet).filter((v) => typeof v === "string")) {
      for (const marker of DEVNET_MARKERS) expect(value).not.toMatch(marker);
    }
    expect(NETWORKS.mainnet.chain).toBe("solana:mainnet");
  });

  it("a mainnet build resolves its own RPC and mainnet's chain, Collector Crypt API and USDC", async () => {
    const config = await configFor("mainnet", { upstream: UPSTREAM });
    expect(config.NETWORK).toBe("mainnet");
    expect(config.RPC_URL).toBe(UPSTREAM);
    expect(config.serverRpcUrl()).toBe(UPSTREAM);
    expect(config.CHAIN).toBe("solana:mainnet");
    expect(config.CC_API).toBe("https://gacha.collectorcrypt.com");
    expect(config.USDC_MINT).toBe("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
    expect(config.WINDOW_SECS).toBe(72 * 3600);
    for (const value of [config.RPC_URL, config.CHAIN, config.CC_API, config.USDC_MINT]) {
      for (const marker of DEVNET_MARKERS) expect(value).not.toMatch(marker);
    }
  });

  it("a mainnet build with no RPC set is refused, naming the setting, and never falls back to a public endpoint", async () => {
    const env = {
      NEXT_PUBLIC_NETWORK: "mainnet",
      RPC_UPSTREAM_URL: undefined,
      NEXT_PUBLIC_RPC_URL: undefined,
    };
    await expect(nextConfigWith(env)).rejects.toThrow(/RPC_UPSTREAM_URL/);
    expect(NETWORKS.mainnet.rpc).toBeUndefined();
    // a script that reads no RPC still loads the config on mainnet; the server's RPC is refused only when asked for
    const config = await configFor("mainnet");
    expect(() => config.serverRpcUrl()).toThrow(/RPC_UPSTREAM_URL/);
    expect((await configFor("mainnet", { browser: true })).RPC_URL).toBe("/api/rpc");
  });

  it("a mainnet build with RPC_UPSTREAM_URL or NEXT_PUBLIC_RPC_URL builds, and devnet needs neither", async () => {
    const none = { RPC_UPSTREAM_URL: undefined, NEXT_PUBLIC_RPC_URL: undefined };
    for (const env of [
      { ...none, NEXT_PUBLIC_NETWORK: "mainnet", RPC_UPSTREAM_URL: UPSTREAM },
      { ...none, NEXT_PUBLIC_NETWORK: "mainnet", NEXT_PUBLIC_RPC_URL: "https://own.example" },
      { ...none, NEXT_PUBLIC_NETWORK: undefined },
    ]) {
      await expect(nextConfigWith(env)).resolves.toBeDefined();
    }
    const fromPublicSetting = await configFor("mainnet", { publicUrl: "https://own.example" });
    expect(fromPublicSetting.RPC_URL).toBe("https://own.example");
    expect(fromPublicSetting.serverRpcUrl()).toBe("https://own.example");
  });

  it("a build with no network set is devnet throughout", async () => {
    const config = await configFor(undefined);
    expect(config.NETWORK).toBe("devnet");
    expect(config.RPC_URL).toBe(NETWORKS.devnet.rpc);
    expect(config.CHAIN).toBe("solana:devnet");
  });

  it("no source file outside the network table names a devnet endpoint, chain or mint", () => {
    const src = join(__dirname, "../src");
    const literals = devnetLiterals;
    const found: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.tsx?$/.test(name) && !path.endsWith(join("lib", "config.ts"))) {
          const text = readFileSync(path, "utf8");
          for (const literal of literals) if (text.includes(literal)) found.push(`${path}: ${literal}`);
        }
      }
    };
    walk(src);
    expect(found, "take the value from NETWORKS in src/lib/config.ts instead").toEqual([]);
  });
});
