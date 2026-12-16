import type { Address } from "@solana/kit";
import { describe, expect, it, vi } from "vitest";
import { approvalLine } from "../src/lib/approval";
import { SETTLE_LOOKUP_TABLE } from "../src/lib/lookupTable";
import { createAttestorDeps, createPreflightDeps } from "../src/server/attestor-deps";

const asked = vi.hoisted(() => [] as Address[]);

vi.mock("@kasor/service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@kasor/service")>()),
  createChain: () => ({ getConfig: async () => ({ usdcMint: SETTLE_LOOKUP_TABLE }) }),
  loadLookupTable: async (_rpc: string, table: Address) => {
    asked.push(table);
    return { [table]: [] };
  },
  loadOurPnftTable: async (_rpc: string, table: Address) => ({ [table]: [] }),
  loadOurCompressedTable: async (_rpc: string, table: Address) => ({ [table]: [table] }),
}));

const signer = { address: "FXGSN6NUqMZ2uABLvo3PhCQP7Ce7wBym441RdP4cuE5V" } as never;

describe("the Attestor's dependencies", () => {
  it("carry the lookup table the Settle uses, so a Draw with a long memo still fits in one transaction", async () => {
    asked.length = 0;
    const deps = await createAttestorDeps({
      signer,
      rpcUrl: "https://api.devnet.solana.com",
      ccApiBase: "https://dev-gacha.collectorcrypt.com",
      gate: {
        allowedPlayers: "everyone",
        allowance: "off",
        emails: "off",
        pnft: "off",
        legacy: "off",
        compressed: "off",
      },
    });
    expect(asked).toEqual([SETTLE_LOOKUP_TABLE]);
    expect(Object.keys(deps.lookupTables ?? {})).toEqual([SETTLE_LOOKUP_TABLE]);
    expect(deps.attestor).toBe(signer);
  });

  it("carry the gates they were given, so none can be left out", async () => {
    const gate = {
      allowedPlayers: ["4f1Ze79zgkrfKP8r9ApcRg17QsR5TWo3gPwP6drAwc1w" as never],
      allowance: "off" as const,
      emails: "off" as const,
      pnft: "off" as const,
      legacy: "off" as const,
      compressed: "off" as const,
    };
    const deps = await createAttestorDeps({
      signer,
      rpcUrl: "https://api.devnet.solana.com",
      ccApiBase: "https://dev-gacha.collectorcrypt.com",
      gate,
    });
    expect(deps.allowedPlayers).toBe(gate.allowedPlayers);
    expect(deps.allowance).toBe("off");
    expect(deps.emails).toBe("off");
  });
});

describe("the Attestor's dependencies for programmable NFTs", () => {
  const gate = {
    allowedPlayers: "everyone" as const,
    allowance: "off" as const,
    emails: "off" as const,
    pnft: { reviewedRuleSetRevision: 2 },
    legacy: "off" as const,
    compressed: "off" as const,
  };
  const base = {
    signer,
    rpcUrl: "https://api.devnet.solana.com",
    ccApiBase: "https://dev-gacha.collectorcrypt.com",
  };
  const PNFT_TABLE = "HKv5pvGESQB7EQyzrypGyhJvP1YSn74uVx9mQWqEH9B8" as never;

  it("refuse to be built without our own lookup table when pNFTs or legacy NFTs are on", async () => {
    await expect(createAttestorDeps({ ...base, gate })).rejects.toThrow(/PNFT_LOOKUP_TABLE is required/);
    const legacy = { ...gate, pnft: "off" as const, legacy: {} };
    await expect(createAttestorDeps({ ...base, gate: legacy })).rejects.toThrow(
      /PNFT_LOOKUP_TABLE is required when LEGACY_NFT_ENABLED is on/,
    );
  });

  it("refuse to be built without our compressed table when compressed Cards are on, and carry it when given", async () => {
    const compressedOn = { ...gate, pnft: "off" as const, compressed: {} };
    await expect(createAttestorDeps({ ...base, gate: compressedOn })).rejects.toThrow(
      /COMPRESSED_LOOKUP_TABLE is required when COMPRESSED_CARDS_ENABLED is on/,
    );
    const table = { [PNFT_TABLE]: [PNFT_TABLE] };
    const deps = await createAttestorDeps({
      ...base,
      gate: compressedOn,
      compressedLookupTable: PNFT_TABLE,
    });
    expect(deps.compressedLookupTables).toEqual(table);
    expect(deps.compressed).toEqual({});
  });

  it("refuse to be built without an alert webhook when pNFTs are on, the preflight's too", async () => {
    await expect(
      createAttestorDeps({
        ...base,
        gate,
        pnftLookupTable: PNFT_TABLE,
      }),
    ).rejects.toThrow(/ALERT_WEBHOOK_URL is required/);
    expect(() => createPreflightDeps({ rpcUrl: base.rpcUrl, gate })).toThrow(/ALERT_WEBHOOK_URL is required/);
  });

  it("send an alert to the webhook, once an hour for each kind, from the Attestor's and the preflight's deps alike", async () => {
    const posted: string[] = [];
    const fetchFn = (async (_url: string, init: RequestInit) => {
      posted.push(String(init.body));
      return new Response("ok");
    }) as never;
    const webhook = "https://hooks.example.com/shared";
    const deps = await createAttestorDeps({
      ...base,
      gate,
      pnftLookupTable: PNFT_TABLE,
      alertWebhookUrl: webhook,
      alertFetch: fetchFn,
    });
    const pre = createPreflightDeps({
      rpcUrl: base.rpcUrl,
      gate,
      alertWebhookUrl: webhook,
      alertFetch: fetchFn,
    });
    const alert = { event: "rule-set-revision-unreviewed" as const, text: "revision 9" };
    await deps.alert?.(alert);
    await pre.alert(alert);
    expect(posted).toHaveLength(1);
  });

  it("keep the Core table and ours apart, and carry the reviewed revision when it is given", async () => {
    const deps = await createAttestorDeps({
      ...base,
      gate,
      pnftLookupTable: PNFT_TABLE,
      alertWebhookUrl: "https://hooks.example.com/a",
    });
    expect(Object.keys(deps.lookupTables ?? {})).toEqual([SETTLE_LOOKUP_TABLE]);
    expect(Object.keys(deps.pnftLookupTables ?? {})).toEqual([PNFT_TABLE]);
    expect(deps.pnft).toEqual({ reviewedRuleSetRevision: 2 });
    expect(typeof deps.alert).toBe("function");
  });
});

describe("approvalLine", () => {
  it("asks a real wallet's owner to approve", () => {
    expect(approvalLine("Phantom")).toBe("Approve in your wallet");
  });
  it("says nothing for a demo or dev wallet, which signs without asking", () => {
    expect(approvalLine("Demo wallet")).toBeUndefined();
    expect(approvalLine("Dev wallet")).toBeUndefined();
  });
});
