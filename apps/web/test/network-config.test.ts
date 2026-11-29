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

async function configFor(network: string | undefined) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_NETWORK", network);
  vi.stubEnv("NEXT_PUBLIC_RPC_URL", undefined);
  return import("../src/lib/config");
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("network defaults", () => {
  it("the mainnet entry names nothing of devnet", () => {
    for (const value of Object.values(NETWORKS.mainnet).filter((v) => typeof v === "string")) {
      for (const marker of DEVNET_MARKERS) expect(value).not.toMatch(marker);
    }
    expect(NETWORKS.mainnet.chain).toBe("solana:mainnet");
  });

  it("a mainnet build with no RPC set resolves mainnet's RPC, chain, Collector Crypt API and USDC", async () => {
    const config = await configFor("mainnet");
    expect(config.NETWORK).toBe("mainnet");
    expect(config.RPC_URL).toBe("https://api.mainnet-beta.solana.com");
    expect(config.CHAIN).toBe("solana:mainnet");
    expect(config.CC_API).toBe("https://gacha.collectorcrypt.com");
    expect(config.USDC_MINT).toBe("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
    expect(config.WINDOW_SECS).toBe(72 * 3600);
    for (const value of [config.RPC_URL, config.CHAIN, config.CC_API, config.USDC_MINT]) {
      for (const marker of DEVNET_MARKERS) expect(value).not.toMatch(marker);
    }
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
