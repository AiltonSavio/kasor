import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { backupNow, missingSetting as missing, newPacksOff } from "@/server/purchases/runtime";
import { openPurchaseStore } from "@/server/purchases/store";

const missingSetting = (env: Record<string, string | undefined>, network: "devnet" | "mainnet") =>
  missing(env as unknown as NodeJS.ProcessEnv, network);

const devnet = { PURCHASE_DB_FILE: "/tmp/does-not-matter.sqlite" };

describe("the settings a sale needs", () => {
  it("devnet needs only the purchase file", () => {
    expect(missingSetting(devnet, "devnet")).toBeUndefined();
    expect(missingSetting({}, "devnet")).toMatch(/PURCHASE_DB_FILE/);
  });

  it("a second provider that is the first under another spelling is refused on any network", () => {
    const same = {
      ...devnet,
      PURCHASE_RPC_URL: "https://archive.example/key",
      PURCHASE_RPC_URL_2: "https://ARCHIVE.example.:8443/other",
    };
    expect(missingSetting(same, "devnet")).toMatch(/same provider/);
    expect(
      missingSetting({ ...same, PURCHASE_RPC_URL_2: "https://other.example" }, "devnet"),
    ).toBeUndefined();
    expect(
      missingSetting({ ...devnet, PURCHASE_RPC_URL_2: "https://api.devnet.solana.com/" }, "devnet"),
    ).toMatch(/same provider/);
    expect(
      missingSetting(
        { ...devnet, RPC_UPSTREAM_URL: "https://a.example", PURCHASE_RPC_URL_2: "https://a.example:1" },
        "devnet",
      ),
    ).toMatch(/same provider/);
  });

  it("mainnet needs two providers, a backup folder, no test switch, and a captured treasury", () => {
    const base = {
      PURCHASE_DB_FILE: "/nowhere/purchases.sqlite",
      PURCHASE_RPC_URL: "https://a.example",
      PURCHASE_RPC_URL_2: "https://b.example",
      PURCHASE_BACKUP_DIR: "/nowhere/backups",
      PURCHASE_DB_INIT: "1",
    };
    expect(missingSetting({ ...base, PURCHASE_RPC_URL: undefined }, "mainnet")).toMatch(/PURCHASE_RPC_URL/);
    expect(missingSetting({ ...base, PURCHASE_RPC_URL_2: undefined }, "mainnet")).toMatch(
      /PURCHASE_RPC_URL_2/,
    );
    expect(missingSetting({ ...base, PURCHASE_BACKUP_DIR: undefined }, "mainnet")).toMatch(
      /PURCHASE_BACKUP_DIR/,
    );
    expect(missingSetting({ ...base, PURCHASE_OPENER: "off" }, "mainnet")).toMatch(/test switch/);
    expect(missingSetting({ ...base, PURCHASE_PROVER: "off" }, "mainnet")).toMatch(/test switch/);
    expect(missingSetting({ ...base, PURCHASE_DB_INIT: undefined }, "mainnet")).toMatch(/does not exist/);
    expect(missingSetting(base, "mainnet")).toMatch(/treasury/);
  });

  it("mainnet makes no new Pack without the partner key, and still runs the Packs already paid", () => {
    const base = {
      PURCHASE_DB_FILE: "/nowhere/purchases.sqlite",
      PURCHASE_RPC_URL: "https://a.example",
      PURCHASE_RPC_URL_2: "https://b.example",
      PURCHASE_BACKUP_DIR: "/nowhere/backups",
      PURCHASE_DB_INIT: "1",
    };
    expect(newPacksOff(base, "mainnet")).toBe("CC_PARTNER_KEY is not set");
    expect(missingSetting(base, "mainnet")).not.toMatch(/CC_PARTNER_KEY/);
    expect(newPacksOff({ ...base, CC_PARTNER_KEY: "k" }, "mainnet")).toBeUndefined();
    expect(newPacksOff({ ...base, CC_PARTNER_KEY_FILE: "/k" }, "mainnet")).toBeUndefined();
    expect(newPacksOff(devnet, "devnet")).toBeUndefined();
  });
});

describe("backups", () => {
  it("keeps 24 copies, and never drops a copy that holds more Purchases than the file does now", () => {
    const dir = mkdtempSync(join(tmpdir(), "backups-"));
    const reserve = (store: ReturnType<typeof openPurchaseStore>, i: number) =>
      store.reserve({
        wallet: `w${i}`,
        packType: "p",
        price: 1,
        attempt: `a${i}`,
        holderHash: `h${i}`,
        now: i,
      });
    const full = openPurchaseStore({ file: join(dir, "full.sqlite"), network: "devnet" });
    for (let i = 0; i < 5; i++) reserve(full, i);
    const fuller = backupNow(full, join(dir, "b"), 1_000);
    full.close();
    const restored = openPurchaseStore({ file: join(dir, "restored.sqlite"), network: "devnet" });
    reserve(restored, 100);
    for (let i = 0; i < 30; i++) backupNow(restored, join(dir, "b"), 2_000_000 + i * 1000);
    restored.close();
    const kept = readdirSync(join(dir, "b"));
    expect(kept).toContain(fuller.split("/").at(-1));
    expect(kept.length).toBe(25);
    rmSync(dir, { recursive: true, force: true });
  });
});
