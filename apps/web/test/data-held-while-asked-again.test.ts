import { notifyManager, type QueryKey, QueryObserver, type QueryObserverResult } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { newDataClient } from "../src/lib/data/client";

/** A read whose answers the test hands out one at a time. */
function scripted<T>() {
  const calls: { resolve: (v: T) => void; reject: (e: unknown) => void }[] = [];
  const fn = () =>
    new Promise<T>((resolve, reject) => {
      calls.push({ resolve, reject });
    });
  return { fn, calls };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

/** What a screen would draw: React reads the observer once its batch of changes is done, as `useQuery` does. */
function watch<T, K extends QueryKey>(observer: QueryObserver<T, Error, T, T, K>) {
  const seen: QueryObserverResult<T>[] = [];
  const stop = observer.subscribe(notifyManager.batchCalls(() => seen.push(observer.getCurrentResult())));
  return { seen, stop };
}

describe("a read asked again draws from its last answer", () => {
  it("keeps a refusal with nothing to show while it is asked again, never going back to pending", async () => {
    const client = newDataClient();
    const read = scripted<string>();
    const observer = new QueryObserver(client, { queryKey: ["token", "x"], queryFn: read.fn, retry: false });
    const { seen, stop } = watch(observer);
    await settle();
    const refusal = new Error("PRICES_UNAVAILABLE");
    read.calls[0]?.reject(refusal);
    await settle();
    expect(observer.getCurrentResult()).toMatchObject({ status: "error", error: refusal });

    const from = seen.length;
    void observer.refetch();
    await settle();
    expect(observer.getCurrentResult()).toMatchObject({ status: "error", error: refusal, isFetching: true });

    read.calls[1]?.resolve("answer");
    await settle();
    expect(observer.getCurrentResult()).toMatchObject({ status: "success", data: "answer", error: null });
    expect(seen.slice(from).map((r) => r.status)).not.toContain("pending");
    stop();
  });

  it("keeps the newest refusal when it is refused again", async () => {
    const client = newDataClient();
    const read = scripted<string>();
    const observer = new QueryObserver(client, { queryKey: ["token", "y"], queryFn: read.fn, retry: false });
    const { stop } = watch(observer);
    await settle();
    read.calls[0]?.reject(new Error("first"));
    await settle();
    void observer.refetch();
    await settle();
    const second = new Error("second");
    read.calls[1]?.reject(second);
    await settle();
    void observer.refetch();
    await settle();
    expect(observer.getCurrentResult()).toMatchObject({ status: "error", error: second, isFetching: true });
    stop();
  });

  it("keeps an answer through a refresh that fails", async () => {
    const client = newDataClient();
    const read = scripted<string>();
    const observer = new QueryObserver(client, { queryKey: ["token", "z"], queryFn: read.fn, retry: false });
    const { stop } = watch(observer);
    await settle();
    read.calls[0]?.resolve("answer");
    await settle();
    void observer.refetch();
    await settle();
    expect(observer.getCurrentResult()).toMatchObject({ data: "answer", isFetching: true });
    read.calls[1]?.reject(new Error("busy"));
    await settle();
    expect(observer.getCurrentResult()).toMatchObject({ data: "answer", status: "error" });
    stop();
  });

  it("starts a read never answered as pending", async () => {
    const client = newDataClient();
    const read = scripted<string>();
    const observer = new QueryObserver(client, {
      queryKey: ["token", "fresh"],
      queryFn: read.fn,
      retry: false,
    });
    const { stop } = watch(observer);
    await settle();
    expect(observer.getCurrentResult()).toMatchObject({ status: "pending", isFetching: true });
    stop();
  });

  it("forgets the refusal when the read is reset, which starts it again from pending", async () => {
    const client = newDataClient();
    const read = scripted<string>();
    const observer = new QueryObserver(client, { queryKey: ["token", "w"], queryFn: read.fn, retry: false });
    const { stop } = watch(observer);
    await settle();
    read.calls[0]?.reject(new Error("refused"));
    await settle();
    void client.resetQueries({ queryKey: ["token", "w"] });
    await settle();
    expect(observer.getCurrentResult()).toMatchObject({ status: "pending" });
    stop();
  });
});
