// @vitest-environment happy-dom
import {
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
  SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR,
  SolanaError,
} from "@solana/kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmationUnknown, NotSent, TransactionExpired } from "@/lib/chain";
import { newDataClient } from "@/lib/data/client";
import { newSplit, openBorrowedSeat } from "@/lib/followUps/newSplit";
import { seat } from "@/lib/followUps/seat";
import { joinSplitWithWallet, moveSplitWithWallet, openSplitWithWallet } from "@/lib/packSplit/client";
import { EarlierSeat, forgetSeat, SeatUnsure, settleSeat } from "@/lib/packSplit/paidSeat";
import { ON_CHAIN_FAILURE, SendMaybeLanded } from "@/lib/rpcRetry";
import { gradeSplit, BEN as SPLIT } from "./fixtures/pack-split";

const net = vi.hoisted(() => ({
  error: undefined as Error | undefined,
  status: undefined as unknown,
  height: 50n,
  down: false,
  whileSent: undefined as (() => void) | undefined,
}));
vi.mock("../src/lib/chain", async (original) => ({
  ...(await original<typeof import("../src/lib/chain")>()),
  rpc: {
    getLatestBlockhash: () => ({
      send: async () => ({
        value: { blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 100n },
      }),
    }),
  },
  sendAndConfirm: vi.fn(async () => {
    net.whileSent?.();
    if (net.error) throw net.error;
    return "sig";
  }),
}));
vi.mock("@kasor/sdk", async (original) => ({
  ...(await original<typeof import("@kasor/sdk")>()),
  rpcAttemptChain: () => ({
    status: async () => {
      if (net.down) throw new Error("503");
      return net.status;
    },
    blockHeight: async () => net.height,
  }),
}));

const ANA = "11111111111111111111111111111111";
const signTransaction = vi.fn(async (bytes: Uint8Array) => bytes);
const wallet = { name: "Demo", address: ANA, signTransaction } as never;
const open = () => openSplitWithWallet(wallet, { machine: "pokemon_25", question: "grade", answer: 0 });
const join = () =>
  joinSplitWithWallet(
    wallet,
    gradeSplit({ address: SPLIT, joinDeadline: Math.floor(Date.now() / 1000) + 300 }),
    2,
    { client: newDataClient() },
  );
const badGateway = () =>
  new SolanaError(SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR, {
    statusCode: 502,
    message: "Bad gateway",
    headers: new Headers(),
  });

beforeEach(() => {
  Object.assign(net, { error: undefined, status: undefined, height: 50n, down: false, whileSent: undefined });
  signTransaction.mockClear();
  localStorage.clear();
  forgetSeat(ANA);
  vi.stubGlobal("fetch", async () =>
    Response.json({
      ok: true,
      transaction: Buffer.from(new Uint8Array(200).fill(1)).toString("base64"),
      lastValidBlockHeight: "100",
      split: SPLIT,
      answers: ["PSA 10"],
      prices: ["8900000"],
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe.each([
  ["opening a Split", open],
  ["joining one", join],
])("a press after %s could not be confirmed", (_, take) => {
  beforeEach(async () => {
    net.error = badGateway();
    await expect(take()).rejects.toBeInstanceOf(SeatUnsure);
    net.error = undefined;
    signTransaction.mockClear();
  });

  it.each([
    ["opens", open],
    ["joins", join],
  ])("%s nothing when the first one landed, and names its Split", async (_, again) => {
    net.status = { status: "landed" };
    const pressed = again();
    await expect(pressed).rejects.toBeInstanceOf(EarlierSeat);
    await expect(pressed).rejects.toMatchObject({ split: SPLIT });
    expect(signTransaction).not.toHaveBeenCalled();
  });

  it("signs nothing while Solana cannot say, or cannot be asked", async () => {
    await expect(open()).rejects.toBeInstanceOf(SeatUnsure);
    net.down = true;
    await expect(join()).rejects.toBeInstanceOf(SeatUnsure);
    expect(signTransaction).not.toHaveBeenCalled();
  });

  it("goes on once the first one surely failed", async () => {
    net.height = 101n;
    await take();
    expect(signTransaction).toHaveBeenCalledTimes(1);
  });

  it("goes on for another wallet, and once the Player has seen their seat", async () => {
    net.status = { status: "landed" };
    await openSplitWithWallet({ ...(wallet as object), address: "Ben" } as never, {
      machine: "pokemon_25",
      question: "grade",
      answer: 0,
    });
    forgetSeat(ANA, SPLIT);
    await take();
    expect(signTransaction).toHaveBeenCalledTimes(2);
  });
});

it("remembers a payment from before it is sent, so a reload while it is pending still knows it", async () => {
  let pending: Promise<unknown> | undefined;
  net.status = { status: "landed" };
  net.whileSent = () => {
    pending = settleSeat(ANA).catch((error: unknown) => error);
  };
  await open();
  await expect(pending).resolves.toMatchObject({ split: SPLIT });
});

it("keeps a newer payment when an older press ends late", async () => {
  const newer = JSON.stringify({
    split: "Newer",
    signature: "s",
    lastValidBlockHeight: "100",
    at: Date.now(),
  });
  net.status = { status: "landed" };
  net.whileSent = () => localStorage.setItem(`kasor:split-seat-unsure:${ANA}`, newer);
  await open();
  await expect(settleSeat(ANA)).rejects.toMatchObject({ split: "Newer" });
});

it("remembers nothing of a payment that went through", async () => {
  await open();
  net.status = { status: "landed" };
  await expect(open()).resolves.toBe(SPLIT);
});

it("asks Solana's history before it calls a payment expired, as after a phone that slept", async () => {
  net.error = new TransactionExpired();
  net.status = { status: "landed" };
  await expect(open()).resolves.toBe(SPLIT);
  net.down = true;
  await expect(open()).rejects.toBeInstanceOf(SeatUnsure);
});

it("does not move a Player whose earlier payment is not settled", async () => {
  net.error = badGateway();
  await expect(open()).rejects.toBeInstanceOf(SeatUnsure);
  signTransaction.mockClear();
  const mine = gradeSplit();
  await expect(
    moveSplitWithWallet(
      wallet,
      mine,
      { split: mine, answer: 0 },
      { client: newDataClient(), token: undefined },
    ),
  ).rejects.toBeInstanceOf(SeatUnsure);
  net.status = { status: "landed" };
  await expect(
    moveSplitWithWallet(
      wallet,
      mine,
      { split: mine, answer: 0 },
      { client: newDataClient(), token: undefined },
    ),
  ).rejects.toBeInstanceOf(EarlierSeat);
  expect(signTransaction).not.toHaveBeenCalled();
});

describe("a Split opened with borrowed money", () => {
  const borrowed = () =>
    openBorrowedSeat({
      wallet,
      open: { machine: "pokemon_25", question: "grade", answer: 0, maxPrice: 8_900_000n },
      onProgress: () => {},
    });

  it("is known to the next Take when it could not be confirmed", async () => {
    net.error = badGateway();
    await expect(borrowed()).resolves.toMatchObject({ ok: false, again: { attempt: { split: SPLIT } } });
    net.error = undefined;
    net.status = { status: "landed" };
    signTransaction.mockClear();
    await expect(open()).rejects.toMatchObject({ split: SPLIT });
    expect(signTransaction).not.toHaveBeenCalled();
  });

  it.each([
    ["a new Split", () => newSplit().check],
    ["a seat in an open one", () => seat.check],
  ])("is refused for %s before the Loan, when an earlier seat went through", async (_, checkOf) => {
    const choice = { kind: "any" };
    const check = () => checkOf()?.({ choice, player: ANA } as never);
    await expect(check()).resolves.toEqual({ ok: true, choice });
    net.error = badGateway();
    await expect(open()).rejects.toBeInstanceOf(SeatUnsure);
    await expect(check()).resolves.toMatchObject({
      ok: false,
      message: expect.stringContaining("could not confirm"),
    });
    net.status = { status: "landed" };
    await expect(check()).resolves.toMatchObject({
      ok: false,
      message: expect.stringContaining("Nothing was borrowed"),
    });
    await expect(check()).resolves.toEqual({ ok: true, choice });
  });

  it("is not opened while a seat paid for before is not settled", async () => {
    net.error = badGateway();
    await expect(open()).rejects.toBeInstanceOf(SeatUnsure);
    net.error = undefined;
    signTransaction.mockClear();
    await expect(borrowed()).resolves.toMatchObject({ ok: false });
    expect(signTransaction).not.toHaveBeenCalled();
  });
});

it("does not bring back in this tab what another tab has settled", async () => {
  net.error = badGateway();
  await expect(open()).rejects.toBeInstanceOf(SeatUnsure);
  localStorage.clear();
  await expect(settleSeat(ANA)).resolves.toBeUndefined();
});

it("does not call a payment the chain refused expired, when the phone slept meanwhile", async () => {
  net.error = new TransactionExpired();
  net.status = { status: "refused", err: "SeatTaken" };
  await expect(open()).rejects.toThrow(ON_CHAIN_FAILURE);
});

it("forgets a payment a day later", async () => {
  net.error = badGateway();
  await expect(open()).rejects.toBeInstanceOf(SeatUnsure);
  net.error = undefined;
  net.status = { status: "landed" };
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 86_400_001);
  await expect(open()).resolves.toBe(SPLIT);
  vi.restoreAllMocks();
});

it("remembers through a reload", async () => {
  net.error = new SendMaybeLanded();
  await expect(open()).rejects.toBeInstanceOf(SeatUnsure);
  net.error = undefined;
  net.status = { status: "landed" };
  vi.resetModules();
  const fresh = await import("@/lib/packSplit/paidSeat");
  await expect(fresh.settleSeat(ANA)).rejects.toMatchObject({ split: SPLIT });
});

it("remembers a result that could not be read", async () => {
  net.error = new ConfirmationUnknown("unread");
  await expect(join()).rejects.toBeInstanceOf(SeatUnsure);
});

it.each([
  ["expired", new TransactionExpired()],
  ["was never sent", new NotSent(new Error("busy"))],
  [
    "was refused",
    new SolanaError(SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE, {} as never),
  ],
])("remembers nothing of a payment that %s", async (_, error) => {
  net.error = error;
  net.height = 101n;
  await expect(open()).rejects.toBe(error);
  net.error = undefined;
  net.status = { status: "landed" };
  await expect(open()).resolves.toBe(SPLIT);
});

it("remembers nothing of an approval the Player declined", async () => {
  signTransaction.mockRejectedValueOnce(new Error("User rejected the request."));
  await expect(open()).rejects.toThrow("rejected");
  await expect(open()).resolves.toBe(SPLIT);
});
