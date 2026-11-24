import {
  getCompiledTransactionMessageDecoder,
  getCompiledTransactionMessageEncoder,
  getTransactionDecoder,
  getTransactionEncoder,
} from "@solana/kit";
import { describe, expect, it } from "vitest";
import { parseOrderResponse } from "../src/lib/predict/order";
import { checkOrderTransaction, KNOWN_COSIGNERS, type OrderCheckField } from "../src/lib/predict/orderCheck";
import build from "./fixtures/predict-order-build-full.json";

// A real build from Jupiter's API on 2026-11-24: a $5 buy on a Polymarket-sourced market for a funded wallet that is not ours.
const OWNER = "Hk8L4ScWRYhtEbTcZDVfPwuAA1hqQaK7ShqH2ZKEShab";
const placed = parseOrderResponse(build);
const shown = { owner: OWNER, amount: 5_000_000n };

type Msg = {
  header: { numSignerAccounts: number; numReadonlySignerAccounts: number };
  staticAccounts: string[];
  instructions: { programAddressIndex: number; accountIndices?: number[]; data?: Uint8Array }[];
};
type Sigs = Record<string, Uint8Array | null>;

/** Re-encodes the real transaction after a change to its message or its signatures. */
function mutate(edit: (msg: Msg, sigs: Sigs) => void): string {
  const tx = getTransactionDecoder().decode(Buffer.from(build.transaction, "base64"));
  const msg = getCompiledTransactionMessageDecoder().decode(tx.messageBytes) as unknown as Msg;
  const sigs: Sigs = { ...tx.signatures };
  edit(msg, sigs);
  const messageBytes = getCompiledTransactionMessageEncoder().encode(msg as never);
  const out = getTransactionEncoder().encode({ messageBytes, signatures: sigs } as never);
  return Buffer.from(out).toString("base64");
}
const fails = async (transaction: string, field: OrderCheckField, over: Partial<typeof shown> = {}) => {
  const verdict = await checkOrderTransaction(transaction, { ...shown, ...over }, placed);
  expect(verdict.ok).toBe(false);
  if (!verdict.ok) {
    expect(verdict.field).toBe(field);
    expect(verdict.message).toMatch(/Nothing was signed/);
  }
};

describe("the order transaction the API returns, checked before the wallet is asked", () => {
  it("accepts the real build exactly as Jupiter returned it", async () => {
    expect(await checkOrderTransaction(build.transaction, shown, placed)).toEqual({ ok: true });
  });

  it("pins the one co-signer seen on the real builds", () => {
    expect(KNOWN_COSIGNERS).toEqual(["AJooF3xRkSx1PUC5Y9dNZHy9LMHcx5xKhPxj4iW4jepf"]);
  });

  it("refuses something that is not a transaction", async () => {
    await fails("AAAA", "transaction");
    await fails("not base64 at all!!", "transaction");
  });

  it("refuses a different Player as fee payer", async () => {
    await fails(build.transaction, "signers", { owner: "8vwTtv6SzGdBHrysJ8jmd35KTU7fsi6PhuB78HucJxrK" });
  });

  it("refuses a third signer or a co-signer it does not know", async () => {
    await fails(
      mutate((m, sigs) => {
        m.header.numSignerAccounts = 3;
        sigs[m.staticAccounts[2] as string] = new Uint8Array(64).fill(7);
      }),
      "signers",
    );
    await fails(
      mutate((m, sigs) => {
        const other = "Hk8L4ScWRYhtEbTcZDVfPwuAA1hqQaK7ShqH2ZKEShaa";
        const old = m.staticAccounts[1] as string;
        m.staticAccounts[1] = other as never;
        sigs[other] = sigs[old];
        delete sigs[old];
      }),
      "signers",
    );
  });

  it("refuses a co-signer whose signature is missing", async () => {
    await fails(
      mutate((_, sigs) => {
        sigs.AJooF3xRkSx1PUC5Y9dNZHy9LMHcx5xKhPxj4iW4jepf = null;
      }),
      "signers",
    );
  });

  it("refuses a top-level instruction from a program it does not know, such as a plain token approval", async () => {
    await fails(
      mutate((m) => {
        const token = m.staticAccounts.length;
        m.staticAccounts.push("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" as never);
        m.instructions.push({
          programAddressIndex: token,
          accountIndices: [3, 0, 0],
          data: new Uint8Array([4, 255, 255, 255, 255, 255, 255, 255, 255]),
        } as never);
      }),
      "instructions",
    );
  });

  it("refuses a System transfer of SOL", async () => {
    await fails(
      mutate((m) => {
        const system = m.staticAccounts.length;
        m.staticAccounts.push("11111111111111111111111111111111" as never);
        m.instructions.push({
          programAddressIndex: system,
          accountIndices: [0, 3],
          data: new Uint8Array([2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
        } as never);
      }),
      "instructions",
    );
  });

  it("refuses a priority fee beyond what the order needs", async () => {
    await fails(
      mutate((m) => {
        const data = new Uint8Array(m.instructions[0].data as Uint8Array);
        new DataView(data.buffer).setBigUint64(1, 50_000_000_000n, true); // microlamports per unit
        m.instructions[0].data = data as never;
      }),
      "computeBudget",
    );
  });

  it("refuses a swap that sells more USDC than the amount shown", async () => {
    await fails(build.transaction, "spend", { amount: 4_999_999n });
    await fails(
      mutate((m) => {
        const swap = m.instructions[3];
        const data = new Uint8Array(swap.data as Uint8Array);
        new DataView(data.buffer).setBigUint64(8, 6_000_000n, true);
        swap.data = data as never;
      }),
      "spend",
    );
  });

  it("refuses a transaction with no swap, or two", async () => {
    await fails(
      mutate((m) => {
        m.instructions.splice(3, 1);
      }),
      "spend",
    );
    await fails(
      mutate((m) => {
        m.instructions.push({ ...m.instructions[3] });
      }),
      "spend",
    );
  });

  it("refuses an order instruction that does not name the order, the order's account or the position the build announced", async () => {
    for (const key of ["orderPubkey", "orderAtaPubkey", "positionPubkey"] as const) {
      const verdict = await checkOrderTransaction(build.transaction, shown, {
        ...placed,
        [key]: "11111111111111111111111111111111",
      });
      expect(verdict.ok).toBe(false);
      if (!verdict.ok) expect(verdict.field).toBe("order");
    }
  });

  it("refuses an order whose id is not the one announced", async () => {
    const verdict = await checkOrderTransaction(build.transaction, shown, {
      ...placed,
      externalOrderId: "0".repeat(32),
    });
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) expect(verdict.field).toBe("order");
  });

  it("refuses an order instruction the Player does not sign", async () => {
    await fails(
      mutate((m) => {
        const order = m.instructions[4];
        order.accountIndices = (order.accountIndices as number[]).map((i) => (i === 0 ? 3 : i)) as never;
      }),
      "order",
    );
  });

  it("refuses an account creation that is not for the Player's own token account", async () => {
    await fails(
      mutate((m) => {
        const ata = m.instructions[2];
        const idx = [...(ata.accountIndices as number[])];
        idx[2] = 1; // the wallet the account would belong to
        ata.accountIndices = idx as never;
      }),
      "instructions",
    );
  });
});

describe("a round's transaction, for when the rounds switch goes on (written from the docs, not from a real build)", () => {
  it("accepts a swap alone from the Player, and refuses the order instruction of the other route", async () => {
    const { checkRoundTransaction } = await import("../src/lib/predict/orderCheck");
    const swapOnly = mutate((m, sigs) => {
      m.instructions.splice(4, 1);
      m.instructions.splice(2, 1);
      m.header.numSignerAccounts = 1;
      m.header.numReadonlySignerAccounts = 0;
      delete sigs.AJooF3xRkSx1PUC5Y9dNZHy9LMHcx5xKhPxj4iW4jepf;
    });
    expect(checkRoundTransaction(swapOnly, shown)).toEqual({ ok: true });
    expect(checkRoundTransaction(swapOnly, { ...shown, amount: 4_999_999n })).toMatchObject({
      ok: false,
      field: "spend",
    });
    expect(checkRoundTransaction(build.transaction, shown)).toMatchObject({ ok: false });
  });
});
