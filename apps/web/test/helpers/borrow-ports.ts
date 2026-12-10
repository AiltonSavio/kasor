import type { AttestResult } from "@/server/attestor";
import { SPEC_LIMITS } from "../../src/lib/borrow";
import type { BorrowPorts, Resolved } from "../../src/lib/borrowSession/ports";
import type { BorrowSession, BorrowState } from "../../src/lib/borrowSession/session";
import { ConfirmationUnknown, type LimitsRead, TransactionExpired, toBase64 } from "../../src/lib/chain";
import type { Reveal } from "../../src/lib/flow";
import { followUps } from "../../src/lib/followUps";
import type { FollowUps } from "../../src/lib/followUps/port";
import type { OpenLoan } from "../../src/lib/loans";
import type { ChoiceOf, TicketChoice } from "../../src/lib/ticketChoice";
import type { AppWallet } from "../../src/lib/wallet/types";
// The session loads its steps on the first press. Loaded here first, that import settles within `until`'s turns even on a
// busy machine, so the turns still prove that a run never waits on a real timer.
import "../../src/lib/borrowSession/run";

export const CARD = "So11111111111111111111111111111111111111112";
export const ANA = "11111111111111111111111111111111";
export const BEN = "Vote111111111111111111111111111111111111111";

export const LIMITS: LimitsRead = { limits: SPEC_LIMITS, source: "chain" };

export const REVEAL: Reveal = {
  card: { address: CARD, name: "Shanks", imageUrl: "", insuredValue: 150, rarity: "Common" },
  buyback: 150_000_000n,
  buybackEndsAt: new Date(Date.now() + 3 * 86_400_000),
  packType: "onepiece_25",
} as Reveal;

export const TRADE: ChoiceOf<"perps"> = {
  kind: "perps",
  principal: 20_000_000n,
  minDeadline: 0n,
  market: "SOL",
  side: "long",
  leverage: 3,
};

export const borrow = (choice: TicketChoice = TRADE) => ({ borrow: choice, limits: LIMITS, reveal: REVEAL });

/** A clock that moves only when the test says so. */
export function manualClock(start = Date.now()) {
  let now = start;
  const sleepers: { at: number; resolve: () => void }[] = [];
  return {
    now: () => now,
    offsetMs: () => 0,
    sleep: (ms: number, signal?: AbortSignal) =>
      new Promise<void>((resolve, reject) => {
        const stopped = () => reject(new DOMException("The borrow was stopped.", "AbortError"));
        if (signal?.aborted) return stopped();
        const sleeper = { at: now + ms, resolve };
        sleepers.push(sleeper);
        signal?.addEventListener(
          "abort",
          () => {
            sleepers.splice(sleepers.indexOf(sleeper), 1);
            stopped();
          },
          { once: true },
        );
      }),
    /** Moves the time on and wakes every sleeper that is due. */
    async advance(ms: number) {
      now += ms;
      for (const s of sleepers.filter((s) => s.at <= now)) {
        sleepers.splice(sleepers.indexOf(s), 1);
        s.resolve();
      }
      await flush();
    },
    sleeping: () => sleepers.length,
  };
}

/** A wallet that signs only when the test approves, or at once with `auto`. */
export function fakeWallet(address = ANA, auto = true) {
  const asked: { bytes: Uint8Array; approve: () => void }[] = [];
  const wallet: AppWallet = {
    name: "Demo wallet",
    address: address as AppWallet["address"],
    signTransaction: (bytes) =>
      auto
        ? Promise.resolve(signed(bytes))
        : new Promise((resolve) => asked.push({ bytes, approve: () => resolve(signed(bytes)) })),
  };
  return { wallet, asked };
}

const signed = (bytes: Uint8Array) => {
  const out = new Uint8Array(65 + bytes.length);
  out[0] = 1;
  out.fill(bytes[0] ?? 7, 1, 65);
  out.set(bytes, 65);
  return out;
};

export type SendScript = "lands" | "lost" | "not-landed";

/**
 * Every port of a Borrow session in memory: the Card's Loan, the Attestor, Collector Crypt, the chain and the clock.
 * `log` records each thing done, in order, as words a test can read.
 */
export function fakePorts(over: { followUps?: Partial<FollowUps>; loan?: OpenLoan } = {}) {
  const log: string[] = [];
  const clock = manualClock();
  const loans = new Map<string, OpenLoan>();
  if (over.loan) loans.set(CARD, over.loan);
  let loanNumber = over.loan?.loanNumber ?? 7n;
  const answers: (AttestResult | Promise<AttestResult>)[] = [];
  const sends: SendScript[] = [];
  const lookups: { resolve: (s: Resolved) => void }[] = [];
  const draw = (player: string) => {
    const loan = loans.get(CARD);
    if (loan) loans.set(CARD, { ...loan, state: "drawn", player: player as OpenLoan["player"] });
  };
  const attestOk = (): AttestResult => ({
    ok: true,
    transaction: toBase64(new Uint8Array([9, 9, 9])),
    blockhash: "x",
    lastValidBlockHeight: "100",
    draw: {} as never,
    swap: { table: "Table1111111111111111111111111111111111111" },
  });
  // The real adapters, with nothing that leaves the test: the market's price is a fixed $150.
  const adapters: FollowUps = {
    ...followUps({ perps: { price: async () => 150_000_000n } }),
    ...over.followUps,
  };
  const ports: BorrowPorts = {
    network: "devnet",
    card: {
      read: async () => ({
        standard: "core",
        borrowable: true,
        address: CARD,
        name: "Shanks",
        imageUrl: undefined,
        owner: ANA,
      }),
      windowEnd: async () => undefined,
      loan: async () => {
        log.push("read loan");
        return loans.get(CARD);
      },
    },
    attestor: {
      preflight: async () => ({ refused: false }),
      attest: async (ask) => {
        log.push(`attest${ask.split ? " with seat" : ""}${ask.swap ? " with bet" : ""}`);
        return answers.shift() ?? attestOk();
      },
    },
    custody: {
      quote: async () => ({
        price: "150000000",
        expiresAt: Math.floor(clock.now() / 1000) + 600,
        quoteId: "1",
        destinationOwner: "x",
        memo: "",
        ed25519Instruction: { programId: "x", data: "" },
      }),
      keptExpiry: () => undefined,
    },
    drawCheck: {
      load: async () => ({ config: {} as never, lookupTables: {}, collection: ANA as never }),
      check: async () => ({ ok: true }),
    },
    chain: {
      deposit: async (wallet) => {
        await wallet.signTransaction(new Uint8Array([1]));
        log.push("deposit");
        loans.set(CARD, {
          state: "deposited",
          player: wallet.address,
          loanNumber,
          card: CARD,
        } as unknown as OpenLoan);
      },
      sign: async (wallet) => {
        const bytes = await wallet.signTransaction(new Uint8Array([2]));
        log.push("sign draw");
        return bytes;
      },
      send: async () => {
        const script = sends.shift() ?? "lands";
        log.push(`send draw: ${script}`);
        if (script === "not-landed") throw new TransactionExpired();
        if (script === "lost") throw new ConfirmationUnknown("The transaction did not confirm in time.");
        draw(loans.get(CARD)?.player ?? ANA);
        return "DrawSig";
      },
      resolve: (_attempt, signal) =>
        new Promise<Resolved>((resolve, reject) => {
          log.push("resolve draw");
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
          lookups.push({
            resolve: (s) => {
              if (s.landed) draw(loans.get(CARD)?.player ?? ANA);
              resolve(s);
            },
          });
        }),
    },
    receipts: { borrowed: () => log.push("borrow receipt") },
    clock,
    followUps: async () => adapters,
  };
  return {
    ports,
    /** The adapters the ports hand out; a test swaps one in place. */
    adapters,
    log,
    clock,
    loans,
    /** The Attestor's next answer; a promise holds it until the test resolves it. */
    attestWith: (a: AttestResult | Promise<AttestResult>) => answers.push(a),
    refuse: (reason: string) =>
      answers.push({ ok: false, kind: "refused", reason: reason as never, message: "RAW" }),
    sendWill: (s: SendScript) => sends.push(s),
    resolveWith: async (s: Resolved) => {
      lookups.shift()?.resolve(s);
      await flush();
    },
    repaid: () => {
      loans.delete(CARD);
      loanNumber += 1n;
    },
  };
}

/** Lets every pending promise run, without timers, so it works under fake timers too. */
export async function flush() {
  for (let i = 0; i < 200; i++) await Promise.resolve();
}

/** Waits until the session's state passes `pred`. */
export async function until(session: BorrowSession, pred: (s: BorrowState) => boolean): Promise<BorrowState> {
  for (let i = 0; i < 50; i++) {
    if (pred(session.state)) return session.state;
    await new Promise((r) => setTimeout(r, 0));
  }
  throw new Error(`The session never reached the state: it is ${JSON.stringify(session.state, big)}`);
}

const big = (_: string, v: unknown) => (typeof v === "bigint" ? `${v}n` : v);
