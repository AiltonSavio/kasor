import { describe, expect, it } from "vitest";
import { approvalLine } from "../src/lib/approval";
import { SETTLE_LOOKUP_TABLE } from "../src/lib/lookupTable";
import { createAttestorDeps } from "../src/server/attestor-deps";

const signer = { address: "FXGSN6NUqMZ2uABLvo3PhCQP7Ce7wBym441RdP4cuE5V" } as never;

describe("the Attestor's dependencies", () => {
  it("carry the lookup table the Settle uses, so a Draw with a long memo still fits in one transaction", async () => {
    const asked: string[] = [];
    const deps = await createAttestorDeps({
      signer,
      rpcUrl: "https://api.devnet.solana.com",
      ccApiBase: "https://dev-gacha.collectorcrypt.com",
      loadTable: async (_rpc, table) => {
        asked.push(table);
        return { [table]: [] };
      },
    });
    expect(asked).toEqual([SETTLE_LOOKUP_TABLE]);
    expect(Object.keys(deps.lookupTables ?? {})).toEqual([SETTLE_LOOKUP_TABLE]);
    expect(deps.attestor).toBe(signer);
  });
});

describe("approvalLine", () => {
  it("asks a real wallet's owner to approve, the first time as securing the Card", () => {
    expect(approvalLine("Phantom", true)).toBe("Securing your Card. Approve in your wallet");
    expect(approvalLine("Phantom", false)).toBe("Approve in your wallet");
  });
  it("does not ask for an approval a demo or dev wallet gives by itself", () => {
    expect(approvalLine("Demo wallet", true)).toBe("Securing your Card. Approving with your demo wallet");
    expect(approvalLine("Dev wallet", false)).toBe("Approving with the dev wallet");
  });
});
