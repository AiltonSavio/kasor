import {
  buildExit,
  type CardStandard,
  type Exit,
  type ExitChain,
  exitCardAddress,
  findConfigPda,
  findLoanPda,
  type LookupTables,
} from "@kasor/sdk";
import { type Address, address } from "@solana/kit";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { rememberExitReads } from "../src/lib/exitReads";
import type { OpenLoan } from "../src/lib/loans";
import { type ExitWorld, memoryExitChain } from "./helpers/exit-accounts";

const CARD = address("BYbbpywfd3AuB98Djq1zqz2rbCHYiLKM6hG84pNoCe1z");
const ANA = address("Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr");
const TABLE = address("Ck24TLt6CTpYRxnw9E1kzDibNXJuhyoJR6gPiKscs4Rs");
const KEEP_MS = 60_000;

const loanOf = (state: OpenLoan["state"]): OpenLoan => ({
  address: CARD,
  state,
  standard: "core",
  card: CARD,
  player: ANA,
  loanNumber: 7n,
  principal: state === "drawn" ? 20_000_000n : 0n,
  fee: state === "drawn" ? 200_000n : 0n,
  floor: 0n,
  windowEnd: 0n,
  deadline: 0n,
  depositedAt: 0n,
  drawnAt: 0n,
  recoveryAt: 0n,
});

const anaRepays: Exit = { kind: "reclaim", card: CARD, loanNumber: 7n, by: ANA };

/** One Loan on chain and every read the network is asked for, named. */
async function network(state: OpenLoan["state"] = "drawn") {
  const world: { loan: OpenLoan | null } = { loan: loanOf(state) };
  const [loanAddress] = await findLoanPda({ card: CARD });
  const [configAddress] = await findConfigPda();
  const asked: string[] = [];
  const name = (a: Address) =>
    a === loanAddress ? "loan" : a === configAddress ? "config" : a === CARD ? "card" : a;
  const tables: LookupTables = { [TABLE]: [] };
  const chain: ExitChain = {
    async getAccount(a) {
      asked.push(name(a));
      return world.loan ? memoryExitChain(world as ExitWorld).getAccount(a) : null;
    },
    async getLatestBlockhash() {
      asked.push("blockhash");
      return memoryExitChain({ loan: loanOf(state) }).getLatestBlockhash();
    },
    simulateTransaction: async () => ({ ok: true }),
    async lookupTableFor(standard: CardStandard) {
      asked.push(`table ${standard}`);
      return tables;
    },
  };
  return { world, chain, asked };
}

let clock = 0;
const now = () => clock;
beforeEach(() => {
  clock = 1_000_000;
});

describe("the reads an Exit remembers", () => {
  it("after a warm-up, a Core Repay asks the network only for the Loan and the blockhash", async () => {
    const net = await network();
    const reads = rememberExitReads(net.chain, { now, keepMs: KEEP_MS });
    await reads.warm(CARD, "core");
    expect([...net.asked].sort()).toEqual(["card", "config", "table core"]);
    net.asked.length = 0;

    const built = await buildExit(reads.chain, anaRepays);
    expect(built.ok && built.notes.repays).toBe(true);
    expect([...net.asked].sort()).toEqual(["blockhash", "loan"]);
  });

  it("sees a Loan drawn after the warm-up: Ana's Reclaim then repays", async () => {
    const net = await network("deposited");
    const reads = rememberExitReads(net.chain, { now, keepMs: KEEP_MS });
    await reads.warm(CARD, "core");
    const undrawn = await buildExit(reads.chain, anaRepays);
    expect(undrawn.ok && undrawn.notes.repays).toBe(false);

    net.world.loan = loanOf("drawn");
    const drawn = await buildExit(reads.chain, anaRepays);
    expect(drawn.ok && drawn.notes.repays).toBe(true);
  });

  it("sees a Loan closed after the warm-up: nothing is built", async () => {
    const net = await network();
    const reads = rememberExitReads(net.chain, { now, keepMs: KEEP_MS });
    await reads.warm(CARD, "core");
    net.world.loan = null;
    expect(await buildExit(reads.chain, anaRepays)).toMatchObject({ ok: false, reason: "loan-changed" });
  });

  it("reads everything again once the kept reads are older than their time", async () => {
    const net = await network();
    const reads = rememberExitReads(net.chain, { now, keepMs: KEEP_MS });
    await reads.warm(CARD, "core");
    clock += KEEP_MS - 1;
    net.asked.length = 0;
    await buildExit(reads.chain, anaRepays);
    expect([...net.asked].sort()).toEqual(["blockhash", "loan"]);

    clock += 1;
    net.asked.length = 0;
    await buildExit(reads.chain, anaRepays);
    expect([...net.asked].sort()).toEqual(["blockhash", "card", "config", "loan", "table core"]);
  });

  it("reads everything again after it is told to forget", async () => {
    const net = await network();
    const reads = rememberExitReads(net.chain, { now, keepMs: KEEP_MS });
    await reads.warm(CARD, "core");
    reads.forget();
    net.asked.length = 0;
    await buildExit(reads.chain, anaRepays);
    expect([...net.asked].sort()).toEqual(["blockhash", "card", "config", "loan", "table core"]);
  });

  it("does not keep a read that failed or found nothing", async () => {
    const net = await network();
    let down = true;
    const reads = rememberExitReads(
      {
        ...net.chain,
        getAccount: async (a) => {
          if (down) throw new Error("fetch failed");
          return net.chain.getAccount(a);
        },
        lookupTableFor: async (standard) => (down ? null : net.chain.lookupTableFor(standard)),
      },
      { now, keepMs: KEEP_MS },
    );
    await reads.warm(CARD, "core");
    down = false;
    await reads.warm(CARD, "core");
    net.asked.length = 0;
    expect((await buildExit(reads.chain, anaRepays)).ok).toBe(true);
    expect([...net.asked].sort()).toEqual(["blockhash", "loan"]);
  });

  it("two warm-ups during one failing read both end quietly", async () => {
    const net = await network();
    let fail = (_: Error) => {};
    const failing = new Promise<never>((_, reject) => {
      fail = reject;
    });
    let asked = 0;
    const reads = rememberExitReads(
      {
        ...net.chain,
        getAccount: () => {
          asked++;
          return failing;
        },
        lookupTableFor: () => failing,
      },
      { now, keepMs: KEEP_MS },
    );
    const first = reads.warm(CARD, "core");
    await vi.waitFor(() => expect(asked).toBe(2));
    const second = reads.warm(CARD, "core");
    // The second warm-up joins the read after deriving the same addresses; these derivations were asked for after
    // its own, so once they are back it has joined, however slow the machine is.
    await Promise.all([findConfigPda(), exitCardAddress(CARD, "core")]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    fail(new Error("fetch failed"));
    await expect(Promise.all([first, second])).resolves.toBeDefined();
    expect(asked).toBe(2);
  });

  it("a build during a warm-up whose read fails reads that account from the network instead", async () => {
    const net = await network();
    const [loanAddress] = await findLoanPda({ card: CARD });
    let fail = (_: Error) => {};
    const failing = new Promise<never>((_, reject) => {
      fail = reject;
    });
    let answerLoan = () => {};
    const loanBack = new Promise<void>((resolve) => {
      answerLoan = resolve;
    });
    let cardReads = 0;
    let loanAsked = false;
    const reads = rememberExitReads(
      {
        ...net.chain,
        getAccount: async (a) => {
          if (a === CARD && cardReads++ === 0) return failing;
          if (a === loanAddress) {
            loanAsked = true;
            await loanBack;
          }
          return net.chain.getAccount(a);
        },
      },
      { now, keepMs: KEEP_MS },
    );
    const warming = reads.warm(CARD, "core");
    await vi.waitFor(() => expect(cardReads).toBe(1));
    let buildAskedCard = false;
    const building = buildExit(
      {
        ...reads.chain,
        getAccount: (a) => {
          if (a === CARD) buildAskedCard = true;
          return reads.chain.getAccount(a);
        },
      },
      anaRepays,
    );
    await vi.waitFor(() => expect(loanAsked).toBe(true));
    answerLoan();
    await vi.waitFor(() => expect(buildAskedCard).toBe(true));
    fail(new Error("fetch failed"));
    await warming;
    expect((await building).ok).toBe(true);
    expect(cardReads).toBe(2);
  });

  it("a second warm-up while the first is fresh asks the network for nothing", async () => {
    const net = await network();
    const reads = rememberExitReads(net.chain, { now, keepMs: KEEP_MS });
    await reads.warm(CARD, "core");
    net.asked.length = 0;
    await reads.warm(CARD, "core");
    expect(net.asked).toEqual([]);
  });
});
