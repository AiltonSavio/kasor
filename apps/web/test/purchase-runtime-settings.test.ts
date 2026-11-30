// Ticket 61: what must be set before a server sells packs. Anything missing means no packs, never a default.
import { describe, expect, it } from "vitest";
import { missingSetting as missing } from "@/server/purchases/runtime";

/** Settings as a test writes them: only the ones it cares about. */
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
    expect(missingSetting({ ...base, PURCHASE_DB_INIT: undefined }, "mainnet")).toMatch(/does not exist/);
    // everything set: still no packs until a mainnet treasury account has been captured and reviewed (ticket 16)
    expect(missingSetting(base, "mainnet")).toMatch(/treasury/);
  });
});
