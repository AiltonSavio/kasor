// @vitest-environment happy-dom
// Ticket 53: the run behind the wait of Sell, Repay, Give up and Collect. A step ticks only when the work reports it; a failure
// stays on the wait with Try again; a double tap sends once.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dotsText, guardWallet, RunLeft, useActionRun } from "../src/components/useActionRun";

type Api = ReturnType<typeof useActionRun>;
let api: Api;
function Probe() {
  api = useActionRun();
  return null;
}
beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '<div id="r"></div>';
  act(() => {
    createRoot(document.getElementById("r") as HTMLElement).render(<Probe />);
  });
});
afterEach(() => vi.useRealTimers());

const deferred = <T,>() => {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
};
const start = (work: Parameters<Api["begin"]>[0]["work"], finish = vi.fn()) =>
  api.begin({ run: "giveup", amount: "$9.50", walletName: "Demo wallet", work: work, finish });

describe("the run behind the wait", () => {
  it("ticks a step only when the work reports it, and everything only when it is done", async () => {
    const gate = deferred<void>();
    const gate2 = deferred<void>();
    await act(async () => {
      void start(async (r) => {
        await gate.promise;
        r.step(1);
        await gate2.promise;
      });
    });
    expect(dotsText(api.wait)).toBe("now todo todo");
    await act(async () => gate.resolve());
    expect(dotsText(api.wait)).toBe("done now todo");
    await act(async () => gate2.resolve());
    expect(dotsText(api.wait)).toBe("done done done");
    expect(api.wait?.state.phase).toBe("done");
  });

  it("does not tick on a timer", async () => {
    await act(async () => {
      void start(() => new Promise(() => {}));
    });
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(dotsText(api.wait)).toBe("now todo todo");
  });

  it("a double tap sends once", async () => {
    const work = vi.fn(() => new Promise<void>(() => {}));
    await act(async () => {
      void start(work);
      void start(work);
    });
    expect(work).toHaveBeenCalledTimes(1);
  });

  it("a failure stays on the wait with one sentence, and Try again runs the work again", async () => {
    let calls = 0;
    const work = vi.fn(async () => {
      calls += 1;
      if (calls === 1) throw new Error("You declined in your wallet.");
    });
    await act(async () => {
      void start(work);
    });
    expect(api.wait?.state).toMatchObject({ phase: "failed", message: "You declined in your wallet." });
    expect(api.wait?.retry).toBe(true);
    await act(async () => api.retry());
    expect(work).toHaveBeenCalledTimes(2);
    expect(api.wait?.state.phase).toBe("done");
  });

  it("Try again pressed twice runs once", async () => {
    let calls = 0;
    const gate = deferred<void>();
    const work = vi.fn(async () => {
      calls += 1;
      if (calls === 1) throw new Error("no");
      await gate.promise;
    });
    await act(async () => {
      void start(work);
    });
    await act(async () => {
      api.retry();
      api.retry();
    });
    expect(work).toHaveBeenCalledTimes(2);
  });

  it("hands over to the receipt after a short hold, or at once on a tap, and only once", async () => {
    const finish = vi.fn();
    await act(async () => {
      void start(async () => {}, finish);
    });
    expect(finish).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTime(1_500));
    expect(finish).toHaveBeenCalledTimes(1);
    expect(api.wait).toBeUndefined();
    await act(async () => api.proceed());
    expect(finish).toHaveBeenCalledTimes(1);
  });

  it("Back after a failure closes the wait and runs the run's own way back", async () => {
    const back = vi.fn();
    await act(async () => {
      void api.begin({
        run: "sell",
        amount: "$1",
        walletName: "w",
        work: async () => {
          throw new Error("x");
        },
        finish: vi.fn(),
        back,
      });
    });
    act(() => api.dismiss());
    expect(api.wait).toBeUndefined();
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("a run that says it cannot be tried again offers no retry", async () => {
    const { RunStopped } = await import("../src/components/useActionRun");
    await act(async () => {
      void start(async () => {
        throw new RunStopped("The price changed.");
      });
    });
    expect(api.wait?.retry).toBe(false);
    expect(api.wait?.state).toMatchObject({ phase: "failed", message: "The price changed." });
  });

  it("the amount can be corrected by the work once the chain says what moved", async () => {
    await act(async () => {
      void start(async (r) => {
        r.amount("$9.47");
      });
    });
    expect(api.wait?.amount).toBe("$9.47");
  });

  it("leaving a wait that never settles frees the screen: a late answer changes nothing, and a new run can start", async () => {
    const gate = deferred<void>();
    const finish = vi.fn();
    await act(async () => {
      void start(async (r) => {
        r.approving(true);
        await gate.promise;
      }, finish);
    });
    expect(api.wait?.state).toMatchObject({ phase: "running", approving: true });
    act(() => api.leave());
    expect(api.wait).toBeUndefined();
    await act(async () => gate.resolve());
    expect(api.wait).toBeUndefined();
    expect(finish).not.toHaveBeenCalled();
    const next = vi.fn(async () => {});
    await act(async () => {
      void start(next);
    });
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("a send whose answer was lost is unsure, offers no Try again, and says so", async () => {
    const { SendMaybeLanded } = await import("../src/lib/rpcRetry");
    await act(async () => {
      void start(async () => {
        throw new SendMaybeLanded();
      });
    });
    expect(api.wait?.retry).toBe(false);
    expect(api.wait?.state).toMatchObject({ phase: "failed", unsure: true });
  });

  it("an old run's late step, approval or amount cannot move the new run", async () => {
    let old!: Parameters<Parameters<typeof start>[0]>[0];
    const gate = deferred<void>();
    await act(async () => {
      void start(async (r) => {
        old = r;
        await gate.promise;
      });
    });
    act(() => api.leave());
    await act(async () => {
      void start(() => new Promise(() => {}));
    });
    act(() => {
      old.step(2);
      old.approving(true);
      old.amount("$99");
    });
    expect(dotsText(api.wait)).toBe("now todo todo");
    expect(api.wait?.state).toMatchObject({ phase: "running", approving: false });
    expect(api.wait?.amount).toBe("$9.50");
    expect(old.current()).toBe(false);
    await act(async () => gate.resolve());
    expect(dotsText(api.wait)).toBe("now todo todo");
  });
});

describe("the guarded wallet", () => {
  const wallet = (sign: () => Promise<Uint8Array>) => ({
    name: "w",
    address: "A" as never,
    signTransaction: sign,
  });

  it("a run left between two signs never asks the wallet again", async () => {
    let left = false;
    const sign = vi.fn(async () => new Uint8Array([1]));
    const guarded = guardWallet(wallet(sign), { approving: () => undefined, current: () => !left });
    await guarded.signTransaction(new Uint8Array());
    left = true;
    await expect(guarded.signTransaction(new Uint8Array())).rejects.toBeInstanceOf(RunLeft);
    expect(sign).toHaveBeenCalledTimes(1);
  });

  it("a signature that returns after the run was left is dropped", async () => {
    let left = false;
    const sign = vi.fn(async () => {
      left = true;
      return new Uint8Array([1]);
    });
    const guarded = guardWallet(wallet(sign), { approving: () => undefined, current: () => !left });
    await expect(guarded.signTransaction(new Uint8Array())).rejects.toBeInstanceOf(RunLeft);
  });
});
