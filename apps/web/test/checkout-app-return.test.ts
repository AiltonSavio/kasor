import { afterEach, expect, it, vi } from "vitest";
import { announceOpened, tellApp } from "@/lib/checkout/tellApp";

afterEach(() => vi.unstubAllGlobals());
it.each(["popup", "redirect"] as const)("hands back once across replay and reload by %s", (mode) => {
  const postMessage = vi.fn(),
    assign = vi.fn();
  const store = new Map<string, string>();
  vi.stubGlobal("window", {
    opener: { postMessage },
    close: vi.fn(),
    location: { assign },
    sessionStorage: {
      getItem: (k: string) => store.get(k),
      setItem: (k: string, v: string) => store.set(k, v),
    },
  });
  for (let n = 0; n < 2; n++) {
    const ctx = { mode, nonce: "visit" };
    announceOpened(ctx, "id", "https://ben.test/finish");
    tellApp(ctx, { session: "id", status: "sold", amount: "31000000" }, "https://ben.test/finish");
  }
  if (mode === "popup") {
    expect(postMessage.mock.calls).toEqual([
      [expect.objectContaining({ event: "opened" }), "https://ben.test"],
      [expect.objectContaining({ event: "ended", status: "sold", amount: "31000000" }), "https://ben.test"],
    ]);
    expect(assign).not.toHaveBeenCalled();
  } else {
    expect(assign).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("kasor_amount=31000000"));
    expect(postMessage).not.toHaveBeenCalled();
  }
});

it("returns only on first completion and waits for an explicit exit on reload", async () => {
  const { openAppCheckout } = await import("@/lib/checkoutRun/app");
  const { appPorts } = await import("@/lib/checkoutRun/appPorts");
  const { checkoutSessionRead } = await import("@/lib/data/checkout");
  const { QueryClient } = await import("@tanstack/react-query");
  const data = new QueryClient();
  const returnUrl = "https://ben.test/finish?order=1";
  data.setQueryData(checkoutSessionRead("one").queryKey, {
    id: "one",
    app: { id: "ben", name: "Ben", theme: { accent: "red", background: "black", text: "white" } },
    packs: [],
    look: { ribbon: "show", reveal: "rip" },
    returnUrl,
    state: "sold",
    card: { address: "card", name: "Otter", imageUrl: null },
    sale: { signature: "sig", amount: "31000000" },
  });
  const destinations: string[] = [];
  const store = new Map<string, string>();
  vi.stubGlobal("window", {
    location: {
      assign: (url: string) => destinations.push(url),
      set href(url: string) {
        destinations.push(url);
      },
    },
    sessionStorage: {
      getItem: (k: string) => store.get(k),
      setItem: (k: string, v: string) => store.set(k, v),
    },
  });
  const open = () =>
    openAppCheckout(
      appPorts(data, "one", undefined, () => undefined, { mode: "redirect", nonce: "once" }, vi.fn(), {
        begin: vi.fn(),
      }),
    );
  const first = open();
  first.subscribe(() => {})();
  const reload = open();
  const leave = reload.subscribe(() => {});
  expect(destinations).toEqual([expect.stringContaining("kasor_amount=31000000")]);
  reload.done();
  expect(destinations).toEqual([expect.stringContaining("kasor_amount=31000000"), returnUrl]);
  leave();
  data.clear();
});
