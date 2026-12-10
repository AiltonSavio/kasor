import { beforeEach, describe, expect, it } from "vitest";
import { type BrowserEnv, type CheckoutResult, openPackCheckout, readCheckoutReturn } from "../src/index";
import { MESSAGE_TYPE, type WindowMessage } from "../src/protocol";

const KASOR = "https://devnet.kasor.app";
const APP_PAGE = "https://perps.example/deposit";

type FakePopup = { closed: boolean; url: string; location: { href: string }; close(): void };

/** A browser that records what the package does and lets a test play Kasor's window. */
function fakeBrowser(options: { coarse?: boolean; blocksPopups?: boolean; href?: string } = {}) {
  const listeners = new Set<(event: MessageEvent) => void>();
  const timers = new Map<number, () => void>();
  const stored = new Map<string, string>();
  let ids = 0;
  const b = {
    popup: undefined as FakePopup | undefined,
    assigned: [] as string[],
    href: options.href ?? APP_PAGE,
    replaced: [] as string[],
    env: undefined as unknown as BrowserEnv,
    /** Kasor's window posts a message, from its own origin unless told otherwise. */
    post(data: unknown, from = { origin: KASOR, source: "popup" as "popup" | "other" }) {
      const source = from.source === "popup" ? b.popup : { closed: false };
      for (const fn of [...listeners]) fn({ origin: from.origin, source, data } as unknown as MessageEvent);
    },
    tick() {
      for (const fn of [...timers.values()]) fn();
    },
    listening: () => listeners.size,
    running: () => timers.size,
  };
  b.env = {
    open: (url) => {
      if (options.blocksPopups) return null;
      const popup: FakePopup = {
        closed: false,
        url,
        location: {
          set href(to: string) {
            popup.url = to;
          },
          get href() {
            return popup.url;
          },
        },
        close: () => {
          popup.closed = true;
        },
      };
      b.popup = popup;
      return popup as unknown as Window;
    },
    assign: (url) => b.assigned.push(url),
    href: () => b.href,
    replaceUrl: (url) => b.replaced.push(url),
    listen: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    every: (_ms, fn) => {
      const id = ++ids;
      timers.set(id, fn);
      return () => timers.delete(id);
    },
    coarsePointer: () => options.coarse ?? false,
    nonce: () => `nonce${++ids}`,
    storage: {
      get: (k) => stored.get(k) ?? null,
      set: (k, v) => void stored.set(k, v),
      remove: (k) => void stored.delete(k),
    },
  };
  return b;
}

let b: ReturnType<typeof fakeBrowser>;
beforeEach(() => {
  b = fakeBrowser();
});

const start = (extra: Partial<Parameters<typeof openPackCheckout>[0]> = {}, browser = b) => {
  let result: CheckoutResult | undefined;
  void openPackCheckout(
    { app: "ben-perps", returnUrl: APP_PAGE, kasorUrl: KASOR, ...extra },
    browser.env,
  ).then((r) => {
    result = r;
  });
  return { result: () => result };
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const nonceOf = (url: string) => new URL(url).searchParams.get("nonce") as string;
const message = (over: Partial<WindowMessage>): WindowMessage => ({
  type: MESSAGE_TYPE,
  nonce: nonceOf(b.popup?.url ?? ""),
  event: "ended",
  session: "s1",
  status: "sold",
  ...over,
});

describe("on a desktop, in a popup", () => {
  it("opens Kasor's window with the app, the return address and a nonce", () => {
    start({ reference: "ana-17" });
    const url = new URL(b.popup?.url ?? "");
    expect(url.origin + url.pathname).toBe(`${KASOR}/checkout`);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      app: "ben-perps",
      return: APP_PAGE,
      ref: "ana-17",
      mode: "popup",
      nonce: expect.any(String),
    });
  });

  it("opens a session the app's server already opened by its id", () => {
    start({ session: "abc123" });
    const url = new URL(b.popup?.url ?? "");
    expect(url.searchParams.get("session")).toBe("abc123");
    expect(url.searchParams.has("ref")).toBe(false);
  });

  it("opens the window during the click and sends it to the session the app's server opens meanwhile", async () => {
    let give: (id: string) => void = () => {};
    const run = start({ session: () => new Promise<string>((resolve) => (give = resolve)) });
    expect(b.popup?.url).toBe("about:blank");
    give("srv42");
    await settle();
    const url = new URL(b.popup?.url ?? "");
    expect(url.searchParams.get("session")).toBe("srv42");
    expect(url.searchParams.get("mode")).toBe("popup");
    b.post(message({ session: "srv42", status: "sold", amount: "5" }));
    await settle();
    expect(run.result()).toMatchObject({ status: "sold", session: "srv42" });
  });

  it("reports failed and closes the window when the app's server cannot open a session", async () => {
    const run = start({ session: () => Promise.reject(new Error("the app's server is down")) });
    await settle();
    expect(run.result()).toEqual({
      status: "failed",
      session: null,
      error: "the app's server is down",
      via: "popup",
    });
    expect(b.popup?.closed).toBe(true);
  });

  it.each([
    ["sold", { status: "sold", amount: "31000000" }, { status: "sold", session: "s1", amount: "31000000" }],
    ["kept", { status: "kept" }, { status: "kept", session: "s1" }],
    [
      "failed",
      { status: "failed", error: "This app is not registered." },
      { status: "failed", error: "This app is not registered." },
    ],
  ] as const)("reports %s when the window says so, and stops listening", async (_, said, reported) => {
    const run = start();
    b.post(message(said as Partial<WindowMessage>));
    await settle();
    expect(run.result()).toMatchObject({ ...reported, via: "popup" });
    expect(b.listening()).toBe(0);
    expect(b.running()).toBe(0);
  });

  it("reports closed, with the session it had opened, when the Player closes the window without an ending", async () => {
    const run = start();
    b.post(message({ event: "opened", status: undefined }));
    if (b.popup) b.popup.closed = true;
    b.tick();
    await settle();
    expect(run.result()).toEqual({ status: "closed", session: "s1", via: "popup" });
  });

  it("reports closed with no session when the window closed before opening one", async () => {
    const run = start();
    if (b.popup) b.popup.closed = true;
    b.tick();
    await settle();
    expect(run.result()).toEqual({ status: "closed", session: null, via: "popup" });
  });

  it("ignores a message from another origin, another window or another checkout", async () => {
    const run = start();
    b.post(message({}), { origin: "https://evil.example", source: "popup" });
    b.post(message({}), { origin: KASOR, source: "other" });
    b.post(message({ nonce: "someone-else" }));
    b.post({ type: "something-else" });
    await settle();
    expect(run.result()).toBeUndefined();
    expect(b.listening()).toBe(1);
  });

  it("goes by a redirect when the browser blocks the popup", () => {
    const blocked = fakeBrowser({ blocksPopups: true });
    start({}, blocked);
    expect(blocked.assigned).toHaveLength(1);
    expect(new URL(blocked.assigned[0] ?? "").searchParams.get("mode")).toBe("redirect");
  });
});

describe("on a phone, by a redirect", () => {
  it("sends the page to Kasor's window, which comes back to the return address", () => {
    const phone = fakeBrowser({ coarse: true });
    const run = start({}, phone);
    expect(phone.popup).toBeUndefined();
    const url = new URL(phone.assigned[0] ?? "");
    expect(url.searchParams.get("mode")).toBe("redirect");
    expect(run.result()).toBeUndefined();
  });

  it("goes to the session the app's server opens, or reports failed and stays when it cannot", async () => {
    const phone = fakeBrowser({ coarse: true });
    start({ session: async () => "srv7" }, phone);
    await settle();
    expect(new URL(phone.assigned[0] ?? "").searchParams.get("session")).toBe("srv7");

    const down = fakeBrowser({ coarse: true });
    const run = start({ session: () => Promise.reject(new Error("down")) }, down);
    await settle();
    expect(down.assigned).toEqual([]);
    expect(run.result()).toEqual({ status: "failed", session: null, error: "down", via: "redirect" });
  });

  it.each([
    ["sold", "kasor_status=sold&kasor_amount=31000000", { status: "sold", amount: "31000000" }],
    ["kept", "kasor_status=kept", { status: "kept" }],
    ["closed", "kasor_status=closed", { status: "closed" }],
    [
      "failed",
      "kasor_status=failed&kasor_error=Packs%20are%20paused.",
      { status: "failed", error: "Packs are paused." },
    ],
  ])("reads %s on the return, once, and takes Kasor's words out of the address", (_, query, reported) => {
    const phone = fakeBrowser({ coarse: true });
    start({}, phone);
    const nonce = nonceOf(phone.assigned[0] ?? "");
    phone.href = `${APP_PAGE}?tab=funds&kasor_session=s1&${query}&kasor_nonce=${nonce}`;
    expect(readCheckoutReturn(phone.env)).toEqual({ ...reported, session: "s1", via: "redirect" });
    expect(phone.replaced).toEqual([`${APP_PAGE}?tab=funds`]);
    expect(readCheckoutReturn(phone.env)).toBeUndefined();
  });

  it("reads nothing from an address this browser did not send to Kasor", () => {
    const phone = fakeBrowser({
      coarse: true,
      href: `${APP_PAGE}?kasor_session=s1&kasor_status=sold&kasor_nonce=forged`,
    });
    expect(readCheckoutReturn(phone.env)).toBeUndefined();
    const plain = fakeBrowser({ href: APP_PAGE });
    expect(readCheckoutReturn(plain.env)).toBeUndefined();
  });
});

it("refuses options it cannot use before opening anything", async () => {
  await expect(openPackCheckout({ app: "", returnUrl: APP_PAGE }, b.env)).rejects.toThrow(/app/);
  await expect(openPackCheckout({ app: "ben-perps", returnUrl: "/deposit" }, b.env)).rejects.toThrow(
    /returnUrl/,
  );
  expect(b.popup).toBeUndefined();
});
