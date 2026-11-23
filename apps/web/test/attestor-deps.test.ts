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
  it("asks a real wallet's owner to approve", () => {
    expect(approvalLine("Phantom", "Deposit")).toBe("Approve the Deposit in your wallet");
    expect(approvalLine("Phantom", "Borrow")).toBe("Approve the loan in your wallet");
  });
  it("does not ask for an approval a demo or dev wallet gives by itself", () => {
    expect(approvalLine("Demo wallet", "Deposit")).toBe("Signing the Deposit with your demo wallet");
    expect(approvalLine("Dev wallet", "Borrow")).toBe("Signing the loan with the dev wallet");
  });
});
