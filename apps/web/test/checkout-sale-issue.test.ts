import {
  type Address,
  address,
  appendTransactionMessageInstruction,
  type Blockhash,
  compileTransaction,
  createTransactionMessage,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { describe, expect, it } from "vitest";
import { SALES_PAUSED } from "@/lib/salePaused";
import { SaleSwapUnfit, type saleSwapBytes } from "@/lib/saleSwap";
import { SwapRefused } from "@/lib/tokenSwap";
import { saleIssuer } from "@/server/checkout/saleIssue";
import { MEMO, newPlayer } from "./support/packs";

// Before Ana is asked to sign, Kasor runs the sale and its swap on the chain unsigned: one the chain would refuse is
// answered as not fitting, so her sale takes two approvals instead of failing in her wallet.
const CARD = "97nxKhmvVzGKsUR9EyknyY97DmfQ4JHbRamdVHxqeHcf";
const FROG = "FroG333333333333333333333333333333333333pump";

function unsignedMemo(payer: Address, words: string): Uint8Array {
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(payer, m),
    (m) =>
      setTransactionMessageLifetimeUsingBlockhash(
        {
          blockhash: "4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofM" as Blockhash,
          lastValidBlockHeight: 1_000n,
        },
        m,
      ),
    (m) =>
      appendTransactionMessageInstruction({ programAddress: MEMO, data: new TextEncoder().encode(words) }, m),
  );
  return new Uint8Array(getTransactionEncoder().encode(compileTransaction(message)));
}

async function issuer(
  simulated: { err: unknown; logs?: string[] },
  fee: number | null = 15_000,
  allowance?: bigint,
) {
  const ana = await newPlayer();
  const bytes = unsignedMemo(ana.address, "sale and swap");
  const asked: { method: string; params: unknown[] }[] = [];
  const logged: Record<string, unknown>[] = [];
  const built: { card: Address; seller: Address; mint: string }[] = [];
  const build: typeof saleSwapBytes = async (input) => {
    built.push(input);
    return {
      bytes,
      lastValidBlockHeight: 1_000n,
      quoteExpiresAt: 1_800_000_300,
      sale: 31_000_000n,
      outAmount: 41_000n,
      minOut: 40_000n,
      impact: 0.004,
    };
  };
  const issue = saleIssuer({
    network: "mainnet",
    rpc: async <T>(method: string, params: unknown[]) => {
      asked.push({ method, params });
      return (method === "getFeeForMessage" ? { value: fee } : { value: simulated }) as T;
    },
    buybackQuote: async () => ({ status: 200, body: {} }),
    build,
    log: (line) => logged.push(line),
    ...(allowance === undefined ? {} : { salePaused: async (price: bigint) => price > allowance }),
  });
  return { ana, issue, asked, logged, built, bytes };
}

describe("the sale-with-swap Kasor hands to a wallet", () => {
  it("is built for the wallet, its Card and its token, and was run on the chain unsigned first", async () => {
    const { ana, issue, asked, built, bytes } = await issuer({ err: null });
    const issued = await issue({ wallet: ana.address, card: CARD, mint: FROG });
    expect(built).toEqual([{ card: address(CARD), seller: ana.address, mint: FROG }]);
    expect(issued).toEqual({
      transaction: bytes,
      feeLamports: 15_000,
      validUntil: 1_000n,
      sale: 31_000_000n,
      outAmount: 41_000n,
      minOut: 40_000n,
      impact: 0.004,
      quoteExpiresAt: 1_800_000_300,
    });
    const run = asked.find((a) => a.method === "simulateTransaction");
    expect(run?.params).toEqual([
      Buffer.from(bytes).toString("base64"),
      { encoding: "base64", sigVerify: false, commitment: "confirmed" },
    ]);
  });

  it("answers as not fitting when the chain would refuse it, and logs why", async () => {
    const { ana, issue, logged } = await issuer({
      err: { InstructionError: [4, { Custom: 6001 }] },
      logs: ["Program log: slippage"],
    });
    await expect(issue({ wallet: ana.address, card: CARD, mint: FROG })).rejects.toBeInstanceOf(
      SaleSwapUnfit,
    );
    expect(logged).toEqual([
      expect.objectContaining({
        msg: "sale-swap-would-fail",
        card: CARD,
        mint: FROG,
        logs: ["Program log: slippage"],
      }),
    ]);
  });

  it("hands over nothing the buyback's allowance cannot pay, and says selling is paused", async () => {
    const short = await issuer({ err: null }, 15_000, 30_999_999n);
    const refused = short.issue({ wallet: short.ana.address, card: CARD, mint: FROG });
    await expect(refused).rejects.toBeInstanceOf(SwapRefused);
    await expect(refused).rejects.toThrow(SALES_PAUSED);
    expect(short.asked).toEqual([]);
    const enough = await issuer({ err: null }, 15_000, 31_000_000n);
    await expect(
      enough.issue({ wallet: enough.ana.address, card: CARD, mint: FROG }),
    ).resolves.toHaveProperty("sale", 31_000_000n);
  });

  it("hands over nothing when the fee cannot be read", async () => {
    const { ana, issue } = await issuer({ err: null }, null);
    await expect(issue({ wallet: ana.address, card: CARD, mint: FROG })).rejects.toThrow(
      "Network fee unavailable",
    );
  });
});
