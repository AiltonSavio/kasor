import { CheckoutRefused } from "../checkout/api";
import { type PublicSessionView, STALE_APPROVAL, type WindowSession } from "../checkout/session";
import type { CheckoutPorts } from "./ports";

export function issueExpired(error: unknown) {
  return (
    error instanceof CheckoutRefused &&
    (error.code === "APPROVAL_EXPIRED" ||
      error.code === "SWAP_EXPIRED" ||
      error.code === "SALE_NOT_ISSUED" ||
      error.code === "SWAP_NOT_ISSUED")
  );
}

type Session = PublicSessionView | WindowSession;
export type RunCache<S extends Session> = Pick<
  CheckoutPorts["cache"],
  "cancel" | "changed" | "refresh" | "watch"
> & {
  current: () => S | undefined;
  put: (session: S) => void;
};

/** Cache reads may land between visits. Reconcile on every first subscription, including React's replay. */
export function sessionRun<S extends Session, T extends { session?: S }>(cache: RunCache<S>, initial: T) {
  let state = initial;
  let left = false;
  const listeners = new Set<() => void>();
  let stop: (() => void) | undefined;
  const change = (patch: Partial<T>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };
  function subscribe(listener: () => void, observe: () => void, enter: () => void, leave: () => void) {
    left = false;
    listeners.add(listener);
    if (!stop) {
      stop = cache.watch(observe);
      enter();
    }
    return () => {
      listeners.delete(listener);
      if (!listeners.size) {
        left = true;
        stop?.();
        stop = undefined;
        leave();
      }
    };
  }
  async function publish(session: S) {
    await cache.cancel();
    cache.put(session);
  }
  return {
    state: () => state,
    active: () => !left,
    watching: () => listeners.size > 0,
    change,
    subscribe,
    publish,
  };
}

/** Only an issue that cannot fit can turn one approval into two. */
export async function saleIssue<T>(ask: () => Promise<T>) {
  try {
    return await ask();
  } catch (error) {
    if (!(error instanceof CheckoutRefused && error.code === "SALE_SWAP_UNFIT")) throw error;
    return undefined;
  }
}

/** When an issued approval stops being usable, on the run's clock: the server's seconds left, counted from its answer. */
type ApprovalExpiry = { clock: Pick<CheckoutPorts["clock"], "now">; expires: number };

const expired = () => new CheckoutRefused(STALE_APPROVAL, 409, "APPROVAL_EXPIRED");

export async function submitIssued<S extends Session>(
  wallet: Pick<NonNullable<CheckoutPorts["wallet"]>, "sign">,
  transaction: Uint8Array,
  expiry: ApprovalExpiry,
  active: () => boolean,
  send: (signed: Uint8Array) => Promise<S>,
  cancel: () => Promise<void>,
) {
  // Once submission begins, only reconciliation can decide the attempt.
  let signed: Uint8Array;
  if (!active()) {
    await cancel().catch(() => undefined);
    return;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const left = expiry.expires - expiry.clock.now();
    if (left <= 0) throw expired();
    // A wallet that never answers holds the checkout only until the approval can no longer be used.
    signed = await Promise.race([
      wallet.sign(transaction),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(expired()), left);
      }),
    ]);
    // A tab left for the wallet app runs its timers late: an answer after the expiry is as late as none.
    if (expiry.clock.now() >= expiry.expires) throw expired();
  } catch (error) {
    const cancelling = cancel().catch(() => undefined);
    if (!(error instanceof CheckoutRefused && error.code === "APPROVAL_EXPIRED")) await cancelling;
    throw error;
  } finally {
    clearTimeout(timer);
  }
  if (active()) return send(signed);
  await cancel().catch(() => undefined);
}

/** A plain sale may be submitted only once Kasor is following that exact signature. */
export async function registerSale<S extends Session>(
  cache: RunCache<S>,
  signature: string,
  answer: { session: S },
) {
  await cache.cancel();
  cache.put(answer.session);
  if (answer.session.salePending !== signature)
    throw new Error("The sale was not submitted. Check your checkout before trying again.");
}
