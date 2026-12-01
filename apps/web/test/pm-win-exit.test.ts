// Ticket 46: a winning bet's payout and the Repay in one approval: the winnings arrive first, the Repay takes what is owed from
// them, and the Card comes back. Either both happen or neither does.
import { PM_AMM_PROGRAM_ADDRESS, type PmMarket } from "@card-margin/sdk";
import {
  type Address,
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  createTransactionMessage,
  generateKeyPairSigner,
  getTransactionEncoder,
  type Instruction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { OpenLoan } from "../src/lib/loans";
import { collectAndRepay, collectAndRepayInstructions, netAfterRepay } from "../src/lib/pm/winExit";
import { reclaimInstructions } from "../src/lib/standardTx";
import { MAX_TRANSACTION_BYTES, TransactionTooLarge } from "../src/lib/txs";

/** An instruction as the chain sees it: program, accounts with their roles, data. Signer objects are left out. */
const shape = (ix: Instruction) => ({
  program: ix.programAddress,
  accounts: ix.accounts?.map((a) => [a.address, a.role]),
  data: Buffer.from(ix.data ?? []).toString("hex"),
});

/** The wire size of a transaction the Player pays for, holding `instructions`, with no lookup table. */
const sizeOf = (instructions: Instruction[]) =>
  getTransactionEncoder().encode(
    compileTransaction(
      pipe(
        createTransactionMessage({ version: 0 }),
        (m) => setTransactionMessageFeePayer(player, m),
        (m) =>
          setTransactionMessageLifetimeUsingBlockhash(
            { blockhash: "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k" as never, lastValidBlockHeight: 0n },
            m,
          ),
        (m) => appendTransactionMessageInstructions(instructions, m),
      ),
    ),
  ).length;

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
  it("redeems the whole winning balance first, then repays exactly as Repay does", async () => {
    const instructions = await collectAndRepayInstructions({
      loan,
      player,
      ruleSet: null,
      market,
      winnings: 9_510_419n,
    });
    expect(instructions[0]?.programAddress).toBe(PM_AMM_PROGRAM_ADDRESS);
    // claim_winnings, then the amount: 9,510,419 as a little-endian u64
    expect(Buffer.from(instructions[0]?.data ?? []).toString("hex")).toBe("a1d7183b0eecf2dd131e910000000000");
    expect(instructions.slice(1).map(shape)).toEqual(
      (await reclaimInstructions({ loan, player, ruleSet: null })).map(shape),
    );
  });

  it("fits in one transaction for a Card of the first kind, with no lookup table", async () => {
    const instructions = await collectAndRepayInstructions({
      loan,
      player,
      ruleSet: null,
      market,
      winnings: 1n,
    });
    expect(sizeOf(instructions)).toBeLessThanOrEqual(MAX_TRANSACTION_BYTES);
  });

  it("fits for a programmable NFT too, with no lookup table at all (the exit also has the pNFT table)", async () => {
    const ruleSet = (await generateKeyPairSigner()).address;
    const instructions = await collectAndRepayInstructions({
      loan: { ...loan, standard: "pnft" },
      player,
      ruleSet,
      market,
      winnings: 1n,
    });
    // 1,142 bytes on 2026-12-01
    expect(sizeOf(instructions)).toBeLessThanOrEqual(MAX_TRANSACTION_BYTES);
  });

  it("says what stays in the wallet: the winnings less what is owed, and never less than nothing", () => {
    expect(netAfterRepay(9_510_419n, loan.principal + loan.fee)).toBe(4_460_419n);
    expect(netAfterRepay(1_000_000n, loan.principal + loan.fee)).toBe(0n);
  });
});

describe("taking winnings and repaying, as sent", () => {
  const wallet = (address: Address) => ({ address, signTransaction: async (b: Uint8Array) => b }) as never;
  function seams(options: { balance?: bigint; tooLargeWithoutTable?: boolean; noTable?: boolean } = {}) {
    const built: { instructions: Instruction[]; tables?: object }[] = [];
    const deps = {
      balance: vi.fn(async () => options.balance ?? 20_000_000n),
      unsigned: vi.fn(async (_payer: Address, instructions: Instruction[], tables?: object) => {
        built.push({ instructions, tables });
        if (options.tooLargeWithoutTable && !tables) throw new TransactionTooLarge();
        return new Uint8Array([1]);
      }),
      pnftTable: vi.fn(async () => {
        if (options.noTable) throw new Error("capabilities unreachable");
        return { T: [] };
      }),
      forRuleSet: vi.fn(async (_card: Address, build: (ruleSet: Address | null) => Promise<Uint8Array>) =>
        build(player),
      ),
      send: vi.fn(async () => "SIG"),
    };
    return { deps, built };
  }

  it("takes every winning token the wallet holds in the market and repays only this Card's Loan (two Loans, one market)", async () => {
    // Ana holds 8 winning YES from Card A and 12 from Card B: the redemption is the wallet's 20, the Repay is Card A's alone
    const { deps, built } = seams({ balance: 20_000_000n });
    expect(await collectAndRepay(wallet(player), loan, { market, shown: 20_000_000n }, deps)).toBe("SIG");
    const [claim, ...repay] = built[0]?.instructions ?? [];
    expect(
      Buffer.from(claim?.data ?? [])
        .toString("hex")
        .slice(16),
    ).toBe("002d310100000000");
    expect(repay.map(shape)).toEqual((await reclaimInstructions({ loan, player, ruleSet: null })).map(shape));
  });

  it("reads the winnings again just before signing, and stops when they changed since the screen read them", async () => {
    const { deps } = seams({ balance: 12_000_000n });
    await expect(collectAndRepay(wallet(player), loan, { market, shown: 20_000_000n }, deps)).rejects.toThrow(
      /changed/,
    );
    expect(deps.send).not.toHaveBeenCalled();
  });

  it("builds a pNFT exit without a lookup table when it fits, so an unreachable table does not stop it", async () => {
    const { deps, built } = seams({ noTable: true });
    const pnft = { ...loan, standard: "pnft" as const };
    expect(await collectAndRepay(wallet(player), pnft, { market, shown: 20_000_000n }, deps)).toBe("SIG");
    expect(deps.pnftTable).not.toHaveBeenCalled();
    expect(built.map((b) => b.tables)).toEqual([undefined]);
  });

  it("asks for the pNFT table only when the exit does not fit without it", async () => {
    const { deps, built } = seams({ tooLargeWithoutTable: true });
    const pnft = { ...loan, standard: "pnft" as const };
    expect(await collectAndRepay(wallet(player), pnft, { market, shown: 20_000_000n }, deps)).toBe("SIG");
    expect(deps.pnftTable).toHaveBeenCalledTimes(1);
    expect(built.map((b) => b.tables)).toEqual([undefined, { T: [] }]);
  });
});
