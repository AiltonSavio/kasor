import {
  type CheckoutStatus,
  type Deposit,
  isStatus,
  MESSAGE_TYPE,
  RETURN_PARAMS,
  type WindowMessage,
  windowUrl,
} from "./protocol";

export {
  type CheckoutColors,
  type CheckoutLook,
  type CheckoutStatus,
  COLOR_NAMES,
  colorsProblem,
  contrast,
  type Deposit,
  IMAGE_FIELDS,
  imageSize,
  LOOK_FIELDS,
  LOOK_VALUES,
  MAX_IMAGE_BYTES,
  MAX_IMAGE_SIDE,
  MESSAGE_TYPE,
  MIN_CONTRAST,
  RETURN_PARAMS,
  readLook,
  returnWith,
  type WindowMessage,
  windowUrl,
} from "./protocol";

export const DEVNET_KASOR_URL = "https://devnet.kasor.app";

export type OpenOptions = {
  /**
   * The session the app's server opened with its key, which names the app, its return address and its reference. Give a
   * function to ask the app's server during the click: the popup opens at once and goes to the session when it answers.
   */
  session: string | (() => Promise<string>);
  /** Kasor's site. Defaults to the devnet sandbox. */
  kasorUrl?: string;
  /** `auto` (default): a popup with a mouse, a redirect on a touch screen or when the popup is blocked. */
  mode?: "auto" | "popup" | "redirect";
};

/**
 * What the app is told. A hint only: on any result with a session, closed included (the Player may sell, then close the
 * window), the app's server reads the session with its key before crediting anything.
 */
export type CheckoutResult = {
  status: CheckoutStatus;
  session: string | null;
  /** The sale's USDC in base units (6 decimals), when sold. */
  amount?: string;
  deposit?: Deposit;
  error?: string;
  via: "popup" | "redirect";
};

/** The parts of a browser the package uses, so its behaviour can be checked without one. */
export type BrowserEnv = {
  open(url: string): Window | null;
  assign(url: string): void;
  href(): string;
  replaceUrl(url: string): void;
  listen(fn: (event: MessageEvent) => void): () => void;
  every(ms: number, fn: () => void): () => void;
  coarsePointer(): boolean;
  nonce(): string;
  storage: {
    get(key: string): string | null;
    set(key: string, value: string): void;
    remove(key: string): void;
  };
};

const NONCE_KEY = "kasor:checkout-nonce";
const POPUP_FEATURES = "popup,width=440,height=760";
const CLOSED_EVERY_MS = 500;

export function browserEnv(): BrowserEnv {
  return {
    open: (url) => window.open(url, "kasor-checkout", POPUP_FEATURES),
    assign: (url) => window.location.assign(url),
    href: () => window.location.href,
    replaceUrl: (url) => window.history.replaceState(window.history.state, "", url),
    listen: (fn) => {
      window.addEventListener("message", fn);
      return () => window.removeEventListener("message", fn);
    },
    every: (ms, fn) => {
      const id = window.setInterval(fn, ms);
      return () => window.clearInterval(id);
    },
    coarsePointer: () => window.matchMedia("(pointer: coarse)").matches,
    nonce: () => crypto.randomUUID(),
    storage: {
      get: (k) => window.sessionStorage.getItem(k),
      set: (k, v) => window.sessionStorage.setItem(k, v),
      remove: (k) => window.sessionStorage.removeItem(k),
    },
  };
}

/**
 * Opens Kasor's pack checkout. Call it from the click itself: a popup opened later is blocked. The promise settles when the
 * popup ends or closes; after a redirect it never does, and the return page calls `readCheckoutReturn` instead.
 */
export function openPackCheckout(
  options: OpenOptions,
  env: BrowserEnv = browserEnv(),
): Promise<CheckoutResult> {
  if (!options.session) return Promise.reject(new Error("session is required"));
  const kasorUrl = options.kasorUrl ?? DEVNET_KASOR_URL;
  const kasorOrigin = new URL(kasorUrl).origin;
  const nonce = env.nonce();
  const asked = typeof options.session === "function" ? options.session : undefined;
  const given = typeof options.session === "string" ? options.session : null;
  const query = (mode: "popup" | "redirect", session: string) =>
    windowUrl(kasorUrl, { mode, nonce, session });
  const failed = (error: unknown, via: CheckoutResult["via"]): CheckoutResult => ({
    status: "failed",
    session: null,
    error: error instanceof Error ? error.message : String(error),
    via,
  });
  const redirect = async () => {
    const url = query("redirect", given ?? (await (asked as () => Promise<string>)()));
    env.storage.set(NONCE_KEY, nonce);
    env.assign(url);
    return new Promise<CheckoutResult>(() => undefined);
  };
  const mode = options.mode ?? "auto";
  if (mode === "redirect" || (mode === "auto" && env.coarsePointer()))
    return redirect().catch((error: unknown) => failed(error, "redirect"));
  const popup = env.open(given ? query("popup", given) : "about:blank");
  if (!popup) return redirect().catch((error: unknown) => failed(error, "redirect"));

  return new Promise((resolve) => {
    let session = given;
    let done = false;
    const stops: (() => void)[] = [];
    const finish = (result: Omit<CheckoutResult, "via">) => {
      if (done) return;
      done = true;
      for (const stop of stops) stop();
      resolve({ ...result, via: "popup" });
    };
    asked?.().then(
      (id) => {
        if (done) return;
        session = id;
        popup.location.href = query("popup", id);
      },
      (error: unknown) => {
        popup.close();
        finish(failed(error, "popup"));
      },
    );
    stops.push(
      env.listen((event) => {
        const data = event.data as Partial<WindowMessage> | null;
        if (event.origin !== kasorOrigin || event.source !== popup) return;
        if (data?.type !== MESSAGE_TYPE || data.nonce !== nonce) return;
        if (typeof data.session === "string") session = data.session;
        if (data.event !== "ended" || !isStatus(data.status)) return;
        finish({
          status: data.status,
          session,
          ...(typeof data.amount === "string" ? { amount: data.amount } : {}),
          ...(data.status === "sold" && validDeposit(data.deposit) ? { deposit: data.deposit } : {}),
          ...(typeof data.error === "string" ? { error: data.error } : {}),
        });
      }),
    );
    stops.push(
      env.every(CLOSED_EVERY_MS, () => {
        if (popup.closed) finish({ status: "closed", session });
      }),
    );
  });
}

/**
 * On the return address after a redirect: the outcome Kasor's window added, read once and taken out of the address.
 * Undefined when the address carries none, or one this browser did not start.
 */
export function readCheckoutReturn(env: BrowserEnv = browserEnv()): CheckoutResult | undefined {
  const url = new URL(env.href());
  const params = url.searchParams;
  const status = params.get(RETURN_PARAMS.status);
  if (!isStatus(status)) return undefined;
  const nonce = params.get(RETURN_PARAMS.nonce);
  const expected = env.storage.get(NONCE_KEY);
  if (!nonce || nonce !== expected) return undefined;
  env.storage.remove(NONCE_KEY);
  const result: CheckoutResult = { status, session: params.get(RETURN_PARAMS.session), via: "redirect" };
  const amount = params.get(RETURN_PARAMS.amount);
  const error = params.get(RETURN_PARAMS.error);
  const deposit = {
    mint: params.get(RETURN_PARAMS.mint) ?? "",
    amount: params.get(RETURN_PARAMS.units) ?? "",
    decimals: Number(params.get(RETURN_PARAMS.decimals) ?? "NaN"),
  };
  if (status === "sold" && validDeposit(deposit)) result.deposit = deposit;
  if (amount) result.amount = amount;
  if (error) result.error = error;
  for (const name of Object.values(RETURN_PARAMS)) params.delete(name);
  env.replaceUrl(url.toString());
  return result;
}
function validDeposit(d: Deposit | undefined): d is Deposit {
  return (
    !!d &&
    typeof d.mint === "string" &&
    !!d.mint &&
    typeof d.amount === "string" &&
    /^[1-9]\d*$/.test(d.amount) &&
    Number.isInteger(d.decimals) &&
    d.decimals >= 0 &&
    d.decimals <= 255
  );
}
