import type { Address } from "@solana/kit";
import { describe, expect, it, vi } from "vitest";
import { createRunCore, RunLeft, WalletChanged } from "../src/lib/runCore";
import type { AppWallet } from "../src/lib/wallet/types";

const ANA = "Ana1111111111111111111111111111111111111111" as Address;
const BEN = "Ben1111111111111111111111111111111111111111" as Address;
const wallet = (name: "Ana" | "Ben", sign: AppWallet["signTransaction"]): AppWallet => ({
  name,
  address: name === "Ana" ? ANA : BEN,
  signTransaction: sign,
});

const deferred = <T>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((a) => {
    resolve = a;
  });
  return { promise, resolve };
};

describe("the run core", () => {
  it("a run that is left ignores its late result, and a new run can start", async () => {
    const core = createRunCore();
    const answer = deferred<string>();
    let seen!: { current: () => boolean };
    const first = core.begin(async (run) => {
      seen = run;
      return answer.promise;
    });
    core.leave();
    expect(seen.current()).toBe(false);
    answer.resolve("sold");
    expect(await first).toEqual({ kind: "left" });
    expect(await core.begin(async () => "again")).toEqual({ kind: "done", value: "again" });
  });

  it("a second begin while one flies is refused without running its work, and is accepted once the first lands", async () => {
    const core = createRunCore();
    const answer = deferred<string>();
    const first = core.begin(() => answer.promise);
    let secondRan = false;
    const second = await core.begin(async () => {
      secondRan = true;
    });
    expect(second).toEqual({ kind: "busy" });
    expect(secondRan).toBe(false);
    answer.resolve("sold");
    expect(await first).toEqual({ kind: "done", value: "sold" });
    expect(await core.begin(async () => "next")).toEqual({ kind: "done", value: "next" });
  });

  it("a run that fails frees the core for the next one", async () => {
    const core = createRunCore();
    const declined = new Error("You declined in your wallet.");
    expect(
      await core.begin(async () => {
        throw declined;
      }),
    ).toEqual({ kind: "failed", error: declined });
    expect(await core.begin(async () => 1)).toEqual({ kind: "done", value: 1 });
  });

  it("a wallet that changes account mid-run stops it: nothing more is signed and a new run can start", async () => {
    const core = createRunCore();
    const sign = vi.fn(async () => new Uint8Array([1]));
    const ana = wallet("Ana", sign);
    const deposited = deferred<void>();
    const attested = deferred<void>();
    let refused: unknown;
    const run = core.begin(
      async (r) => {
        const guarded = r.guard(ana);
        await guarded.signTransaction(new Uint8Array());
        deposited.resolve();
        await attested.promise;
        expect(r.signal.aborted).toBe(true);
        refused = await guarded.signTransaction(new Uint8Array()).catch((e) => e);
      },
      { account: ana.address },
    );
    await deposited.promise;
    core.account(ana.address);
    core.account(BEN);
    attested.resolve();
    expect(await run).toEqual({ kind: "wallet-changed" });
    expect(refused).toBeInstanceOf(WalletChanged);
    expect(sign).toHaveBeenCalledTimes(1);
    expect(await core.begin(async () => "Ben's run", { account: BEN })).toEqual({
      kind: "done",
      value: "Ben's run",
    });
  });

  it("a wallet that changes account after a stop still ends the run as a wallet change", async () => {
    const core = createRunCore();
    const sign = vi.fn(async () => new Uint8Array([1]));
    const waiting = deferred<void>();
    const settled = deferred<void>();
    let refused: unknown;
    const run = core.begin(
      async (r) => {
        waiting.resolve();
        await settled.promise;
        refused = await r
          .guard(wallet("Ana", sign))
          .signTransaction(new Uint8Array())
          .catch((e) => e);
      },
      { account: ANA },
    );
    await waiting.promise;
    core.stop();
    core.account(BEN);
    settled.resolve();
    expect(await run).toEqual({ kind: "wallet-changed" });
    expect(refused).toBeInstanceOf(WalletChanged);
    expect(sign).not.toHaveBeenCalled();
  });

  it("a run bound to no account keeps running when the wallet's account changes", async () => {
    const core = createRunCore();
    const answer = deferred<string>();
    const unbound = core.begin(() => answer.promise);
    core.account(BEN);
    core.account(undefined);
    answer.resolve("kept");
    expect(await unbound).toEqual({ kind: "done", value: "kept" });
  });

  it("stop during a step ends that step: the run is stopped, nothing more is signed, and the core is free", async () => {
    const core = createRunCore();
    const sign = vi.fn(async () => new Uint8Array([1]));
    const waiting = deferred<void>();
    let refused: unknown;
    const run = core.begin(async (r) => {
      const guarded = r.guard(wallet("Ana", sign));
      const freshPrice = new Promise<void>((_, reject) => {
        r.signal.addEventListener("abort", () => reject(r.signal.reason));
      });
      waiting.resolve();
      try {
        await freshPrice;
      } finally {
        refused = await guarded.signTransaction(new Uint8Array()).catch((e) => e);
      }
    });
    await waiting.promise;
    core.stop();
    expect(await run).toEqual({ kind: "stopped" });
    expect(refused).toBeInstanceOf(DOMException);
    expect((refused as DOMException).name).toBe("AbortError");
    expect(sign).not.toHaveBeenCalled();
    expect(await core.begin(async () => "next")).toEqual({ kind: "done", value: "next" });
  });

  it("a run that answers a stop with its own result keeps that result", async () => {
    const core = createRunCore();
    const waiting = deferred<void>();
    const run = core.begin(async (r) => {
      waiting.resolve();
      await new Promise((resolve) => r.signal.addEventListener("abort", resolve));
      return { stopped: true, deposited: true };
    });
    await waiting.promise;
    core.stop();
    expect(await run).toEqual({ kind: "done", value: { stopped: true, deposited: true } });
  });

  it("a signature that comes back after the run was left is dropped", async () => {
    const core = createRunCore();
    const asked = deferred<void>();
    const approved = deferred<Uint8Array>();
    let dropped: unknown;
    const approvals: boolean[] = [];
    const run = core.begin(async (r) => {
      const guarded = r.guard(
        wallet("Ana", async () => {
          asked.resolve();
          return approved.promise;
        }),
        (on) => approvals.push(on),
      );
      dropped = await guarded.signTransaction(new Uint8Array()).catch((e) => e);
    });
    await asked.promise;
    core.leave();
    approved.resolve(new Uint8Array([1]));
    expect(await run).toEqual({ kind: "left" });
    expect(dropped).toBeInstanceOf(RunLeft);
    expect(approvals).toEqual([true, false]);
  });
});
