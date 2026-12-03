import { findConfigPda, findLoanPda } from "@kasor/sdk";
import { address } from "@solana/kit";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OpenLoan } from "../src/lib/loans";

const hoisted = vi.hoisted(() => ({
  loan: undefined as unknown,
  asked: [] as string[],
  sendFails: false,
}));

vi.mock("../src/lib/chain", async (importActual) => ({
  ...(await importActual<typeof import("../src/lib/chain")>()),
  rpc: {
    getAccountInfo: (asked: string) => ({
      send: async () => {
        hoisted.asked.push(asked);
        const { rpcAccount } = await import("./helpers/exit-accounts");
        return { value: await rpcAccount(asked, { loan: hoisted.loan as never }) };
      },
    }),
    getMultipleAccounts: () => ({
      send: async () => {
        hoisted.asked.push("table");
        const data = new Uint8Array(56);
        new DataView(data.buffer).setBigUint64(4, 2n ** 64n - 1n, true);
        return {
          value: [
            {
              owner: "AddressLookupTab1e1111111111111111111111111",
              data: [Buffer.from(data).toString("base64"), "base64"],
            },
          ],
        };
      },
    }),
    getLatestBlockhash: () => ({
      send: async () => {
        hoisted.asked.push("blockhash");
        return {
          value: { blockhash: "4NCYB3kRT8sCNodPNuCZo8VUh4xqpxM4iPDvpnZhYfPw", lastValidBlockHeight: 9n },
        };
      },
    }),
  },
  sendAndConfirm: async () => {
    if (hoisted.sendFails) throw new Error("Transaction simulation failed");
    return "sent";
  },
}));

const { buildPlayerExit, sendExit, warmExit } = await import("../src/lib/exitChain");

const CARD = address("BYbbpywfd3AuB98Djq1zqz2rbCHYiLKM6hG84pNoCe1z");
const ANA = address("Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr");
const [LOAN] = await findLoanPda({ card: CARD });
const [CONFIG] = await findConfigPda();

const anasLoan: OpenLoan = {
  address: LOAN,
  state: "drawn",
  standard: "core",
  card: CARD,
  player: ANA,
  loanNumber: 7n,
  principal: 20_000_000n,
  fee: 200_000n,
  floor: 0n,
  windowEnd: 0n,
  deadline: 0n,
  depositedAt: 0n,
  drawnAt: 0n,
  recoveryAt: 0n,
};
const anaRepays = { kind: "reclaim", card: CARD, loanNumber: 7n, by: ANA } as const;
const named = () =>
  hoisted.asked.map((a) => (a === LOAN ? "loan" : a === CONFIG ? "config" : a === CARD ? "card" : a)).sort();

beforeEach(async () => {
  hoisted.loan = anasLoan;
  hoisted.sendFails = false;
  await warmExit(CARD, "core");
  hoisted.asked = [];
});

describe("the browser's Exit reads", () => {
  it("after the Loan screen warms them, Ana's Repay reads only the Loan and the blockhash", async () => {
    expect((await buildPlayerExit(anaRepays)).ok).toBe(true);
    expect(named()).toEqual(["blockhash", "loan"]);
  });

  it("a failed send forgets them: the retry reads everything fresh", async () => {
    hoisted.sendFails = true;
    await expect(sendExit(new Uint8Array([1]))).rejects.toThrow("Transaction simulation failed");
    await buildPlayerExit(anaRepays);
    expect(named()).toEqual(["blockhash", "card", "config", "loan", "table"]);
  });

  it("a sent Exit keeps them", async () => {
    expect(await sendExit(new Uint8Array([1]))).toBe("sent");
    await buildPlayerExit(anaRepays);
    expect(named()).toEqual(["blockhash", "loan"]);
  });

  it("a refused build forgets them", async () => {
    expect(await buildPlayerExit({ ...anaRepays, loanNumber: 8n })).toMatchObject({ reason: "loan-changed" });
    hoisted.asked = [];
    await buildPlayerExit(anaRepays);
    expect(named()).toEqual(["blockhash", "card", "config", "loan", "table"]);
  });
});
