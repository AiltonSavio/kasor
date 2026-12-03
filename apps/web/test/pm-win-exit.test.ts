import { readFileSync } from "node:fs";
import {
  buildExit,
  type Exit,
  type ExitResult,
  getReclaimWithDebtInstruction,
  PM_AMM_PROGRAM_ADDRESS,
  type PmMarket,
  transactionInstructions,
} from "@kasor/sdk";
import {
  type Address,
  address,
  createNoopSigner,
  generateKeyPairSigner,
  type Instruction,
} from "@solana/kit";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { COLLECTION, USDC_MINT } from "../src/lib/config";
import { exitToSign } from "../src/lib/exitChain";
import type { OpenLoan } from "../src/lib/loans";
import { collectAndRepay, netAfterRepay } from "../src/lib/pm/winExit";
import { MAX_TRANSACTION_BYTES } from "../src/lib/txs";
import { memoryExitChain } from "./helpers/exit-accounts";

const PNFT_METADATA = new Uint8Array(
  Buffer.from(
    JSON.parse(
      readFileSync(
        new URL("../../../programs/kasor/tests/fixtures/pnft/pnft_metadata.devnet.json", import.meta.url),
        "utf8",
      ),
    ).data,
    "base64",
  ),
);
const TABLE = address("Ck24TLt6CTpYRxnw9E1kzDibNXJuhyoJR6gPiKscs4Rs");

const shape = (ix: Instruction) => ({
  program: ix.programAddress,
  accounts: ix.accounts?.map((a) => a.address),
  data: Buffer.from(ix.data ?? []).toString("hex"),
});
const wallet = (address: Address) => ({ address, signTransaction: async (b: Uint8Array) => b }) as never;

/** Takes the win and repays through the real builder, on a chain that holds this Loan. */
async function winExit(of: OpenLoan, winnings: bigint, tables: Record<Address, Address[]> | null = null) {
  let result: ExitResult | undefined;
  const sent: Uint8Array[] = [];
  const signature = await collectAndRepay(
    wallet(player),
    of,
    { market, shown: winnings },
    {
      balance: async () => winnings,
      build: async (exit) => {
        result = await buildExit(memoryExitChain({ loan: of, metadata: PNFT_METADATA }, tables), exit);
        return exitToSign(result);
      },
      send: async (bytes) => {
        sent.push(bytes);
        return "SIG";
      },
    },
  );
  if (!result?.ok) throw new Error("the Exit was not built");
  return {
    signature,
    sent,
    notes: result.notes,
    instructions: transactionInstructions(result.transaction, tables ?? {}),
  };
}

let player: Address;
let market: PmMarket;
let loan: OpenLoan;

beforeAll(async () => {
  const keys = (await Promise.all(Array.from({ length: 7 }, () => generateKeyPairSigner()))).map(
    (k) => k.address,
  );
  player = keys[0] as Address;
  market = {
    address: keys[1] as Address,
    authority: keys[2] as Address,
    collateralMint: address("Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr"),
    yesMint: keys[3] as Address,
    noMint: keys[4] as Address,
    vault: keys[5] as Address,
    startTs: 0n,
    endTs: 1n,
    liquidity: 1n,
    resolved: true,
    winningSide: 1,
    group: address("11111111111111111111111111111111"),
  };
  loan = {
    address: keys[6] as Address,
    state: "drawn",
    standard: "core",
    card: address("6eMeSUGBxc9W3HB1j3Bi4zh6CmMidxYgjaS1JXUG9H8C"),
    player,
    loanNumber: 3n,
    principal: 5_000_000n,
    fee: 50_000n,
    floor: 12_750_000n,
    windowEnd: 0n,
    deadline: 0n,
    depositedAt: 0n,
    drawnAt: 0n,
    recoveryAt: 0n,
  };
});

describe("collecting winnings and repaying in one approval", () => {
  it("redeems the whole winning balance first, then repays exactly as Repay does, under one compute limit", async () => {
    const { instructions } = await winExit(loan, 9_510_419n);
    expect(instructions).toHaveLength(3);
    expect(Buffer.from(instructions[0]?.data ?? []).toString("hex")).toBe("0230570500");
    expect(instructions[1]?.programAddress).toBe(PM_AMM_PROGRAM_ADDRESS);
    expect(Buffer.from(instructions[1]?.data ?? []).toString("hex")).toBe("a1d7183b0eecf2dd131e910000000000");
    const repay = await getReclaimWithDebtInstruction({
      player: createNoopSigner(player),
      card: loan.card,
      collection: COLLECTION,
      usdcMint: USDC_MINT,
      expectedLoanNumber: loan.loanNumber,
    });
    expect(shape(instructions[2] as Instruction)).toEqual(shape(repay));
  });

  it("fits in one transaction for a Card of the first kind, with no lookup table", async () => {
    const { sent } = await winExit(loan, 1n);
    expect(sent[0]?.length).toBeLessThanOrEqual(MAX_TRANSACTION_BYTES);
  });

  it("fits for a programmable NFT too, with no lookup table at all, so an unreachable table does not stop it", async () => {
    const { sent, notes } = await winExit({ ...loan, standard: "pnft" }, 1n);
    expect(sent[0]?.length).toBeLessThanOrEqual(MAX_TRANSACTION_BYTES);
    expect(notes.lookupTable.state).toBe("unloadable");
  });

  it("goes out on our lookup table when it loads", async () => {
    const { notes } = await winExit({ ...loan, standard: "pnft" }, 1n, { [TABLE]: [USDC_MINT, player] });
    expect(notes.lookupTable).toEqual({ state: "used" });
  });

  it("says what stays in the wallet: the winnings less what is owed, and never less than nothing", () => {
    expect(netAfterRepay(9_510_419n, loan.principal + loan.fee)).toBe(4_460_419n);
    expect(netAfterRepay(1_000_000n, loan.principal + loan.fee)).toBe(0n);
  });
});

describe("taking winnings and repaying, as sent", () => {
  function seams(options: { balance?: bigint } = {}) {
    const asked: Exit[] = [];
    const deps = {
      balance: vi.fn(async () => options.balance ?? 20_000_000n),
      build: vi.fn(async (exit: Exit) => {
        asked.push(exit);
        return new Uint8Array([1]);
      }),
      send: vi.fn(async () => "SIG"),
    };
    return { deps, asked };
  }

  it("takes every winning token the wallet holds in the market and repays only this Card's Loan (two Loans, one market)", async () => {
    const { deps, asked } = seams({ balance: 20_000_000n });
    expect(await collectAndRepay(wallet(player), loan, { market, shown: 20_000_000n }, deps)).toBe("SIG");
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ kind: "reclaim", card: loan.card, loanNumber: 3n, by: player });
    const claims = asked[0]?.first?.instructions ?? [];
    expect(claims).toHaveLength(1);
    expect(
      Buffer.from(claims[0]?.data ?? [])
        .toString("hex")
        .slice(16),
    ).toBe("002d310100000000");
  });

  it("reads the winnings again just before signing, and stops when they changed since the screen read them", async () => {
    const { deps } = seams({ balance: 12_000_000n });
    await expect(collectAndRepay(wallet(player), loan, { market, shown: 20_000_000n }, deps)).rejects.toThrow(
      /changed/,
    );
    expect(deps.build).not.toHaveBeenCalled();
    expect(deps.send).not.toHaveBeenCalled();
  });
});
