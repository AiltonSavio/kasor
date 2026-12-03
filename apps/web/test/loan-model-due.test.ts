import { describe, expect, it } from "vitest";
import {
  derive,
  due,
  fold,
  initial,
  loanPollDelayMs,
  loanReadRetryMs,
  type Observation,
} from "../src/lib/loanModel";
import type { OpenLoan } from "../src/lib/loans";

const T = 1_800_000_000_000;
const SEC = BigInt(T / 1000);
const CARD = "So11111111111111111111111111111111111111112";
const ANA = "AnaWa11et1111111111111111111111111111111111";
const loan: OpenLoan = {
  address: "Loan1111111111111111111111111111111111111111" as never,
  state: "drawn",
  standard: "core",
  card: CARD as never,
  player: ANA as never,
  loanNumber: 7n,
  principal: 30_000_000n,
  fee: 300_000n,
  floor: 38_000_000n,
  windowEnd: SEC + 86_400n,
  deadline: SEC + 7_200n,
  depositedAt: SEC - 600n,
  drawnAt: SEC - 500n,
  recoveryAt: SEC + 82_800n,
};
const info = {
  standard: "core",
  borrowable: true,
  address: CARD,
  name: "Otter",
  imageUrl: undefined,
  owner: ANA,
} as const;
const at = (ms: number) => T + ms;
const start = (network: "devnet" | "mainnet" = "devnet") =>
  initial({ card: CARD, viewer: ANA, network, now: T });
const opened = (obs: Observation[] = [], network: "devnet" | "mainnet" = "devnet") =>
  fold(start(network), [
    { of: "loan", at: at(0), value: loan },
    { of: "info", at: at(0), value: info },
    { of: "claim", at: at(0), value: 0n },
    {
      of: "stored",
      at: at(0),
      for: "loan:7",
      ref: { card: CARD, loanNumber: 7n },
      venue: { key: "none", stored: {} },
    },
    ...obs,
  ]);

describe("on opening", () => {
  it("reads the Loan, the Card, the Claim account and the clock at once", () => {
    expect(due(start())).toEqual({ clock: 0, loan: 0, info: 0, claim: 0 });
  });

  it("does not read a Claim account with no wallet", () => {
    expect(due(initial({ card: CARD, network: "devnet", now: T })).claim).toBeUndefined();
  });
});

describe("a Loan read that failed before any answer", () => {
  it("reads again soon, then every 15 seconds", () => {
    expect([0, 1, 2, 3, 10].map(loanReadRetryMs)).toEqual([2000, 4000, 8000, 15_000, 15_000]);
    const failed = (n: number) =>
      fold(
        start(),
        Array.from({ length: n }, (_, i): Observation => ({ of: "failed", at: at(i), reader: "loan" })),
      );
    expect(due(failed(1)).loan).toBe(at(0) + 2000);
    expect(due(failed(3)).loan).toBe(at(2) + 8000);
    expect(derive(failed(1)).kind).toBe("unread");
  });
});

describe("how often an open Loan is read again", () => {
  it("often from half a minute before the Deadline to ten minutes after, and now and then otherwise", () => {
    const deadline = 1_000_000n;
    expect(loanPollDelayMs(deadline, deadline - 31n)).toBe(10_000);
    expect(loanPollDelayMs(deadline, deadline - 30n)).toBe(1_500);
    expect(loanPollDelayMs(deadline, deadline)).toBe(1_500);
    expect(loanPollDelayMs(deadline, deadline + 600n)).toBe(1_500);
    expect(loanPollDelayMs(deadline, deadline + 601n)).toBe(10_000);
  });

  it("counts from when the last read answered, not from when it was asked", () => {
    expect(due(opened([{ of: "loan", at: at(10_000), heard: at(10_800), value: loan }])).loan).toBe(
      at(20_800),
    );
  });

  it("ten seconds after the last read, and again after a read that failed", () => {
    expect(due(opened()).loan).toBe(at(10_000));
    const failed = opened([{ of: "failed", at: at(10_000), reader: "loan" }]);
    expect(due(failed).loan).toBe(at(20_000));
    expect(derive(failed).kind).toBe("open");
  });

  it("reads the wallet's USDC once for its Player on mainnet, never on devnet", () => {
    expect(due(opened([], "mainnet")).usdc).toBe(0);
    expect(due(opened([{ of: "usdc", at: at(1), value: 5n }], "mainnet")).usdc).toBeUndefined();
    expect(due(opened()).usdc).toBeUndefined();
  });
});

describe("an open Loan screen notices that the Loan closed", () => {
  const gone = opened([{ of: "loan", at: at(10_000), value: null }]);

  it("reads the Card again before saying so, and stops reading the Loan", () => {
    expect(derive(gone).kind).toBe("open");
    expect(due(gone)).toMatchObject({ info: 0 });
    expect(due(gone).loan).toBeUndefined();
    expect(due(gone).claim).toBeUndefined();
  });

  it("then reads the Claim account and the last Exit once", () => {
    const told = fold(gone, [{ of: "info", at: at(10_001), value: info }]);
    expect(due(told)).toMatchObject({ claim: 0, lastExit: 0, stored: 0 });
    const read = fold(told, [
      { of: "claim", at: at(10_002), value: 0n },
      { of: "lastExit", at: at(10_002), value: undefined },
    ]);
    expect(due(read).claim).toBeUndefined();
    expect(due(read).lastExit).toBeUndefined();
  });

  it("closes even when the Card cannot be read again", () => {
    const told = fold(gone, [{ of: "failed", at: at(10_001), reader: "info" }]);
    expect(due(told).lastExit).toBe(0);
  });
});

describe("an Exit that finished on this screen", () => {
  it("keeps the Position it ended for its receipt, instead of recalling the Card's last one", () => {
    const s = fold(opened(), [
      { of: "ended", at: at(5), ended: { kind: "returned", repaid: 30_300_000n, fee: 300_000n } },
    ]);
    expect(due(s).stored).toBeUndefined();
    expect(derive(s)).toMatchObject({ kind: "returned-here", venue: { key: "none" } });
  });
});

describe("a Draw this screen just saw land", () => {
  it("reads the Loan again every 1.5 s while the node is behind", () => {
    const s = fold(initial({ card: CARD, viewer: ANA, network: "devnet", now: T, catchUp: true }), [
      { of: "loan", at: at(0), value: { ...loan, state: "deposited" } },
    ]);
    expect(due(s).loan).toBe(at(1_500));
  });
});
