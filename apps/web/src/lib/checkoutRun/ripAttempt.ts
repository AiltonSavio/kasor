import { type Pack, packOffer } from "../packs";
import { packTerms } from "../ripAgain";

/**
 * One tap owns the checkout until it hands off to the Card or the buyer closes its result. It keeps the Pack as it was
 * shown at the press and the wallet that pressed: nothing else may be paid for by it.
 */
export class RipAttempt {
  readonly pack: Pack;
  readonly terms: ReturnType<typeof packTerms>;
  readonly offer: string;
  readonly controller = new AbortController();
  private phase: "preparing" | "swap" | "payment" | "result" = "preparing";
  private selected = true;
  private sent = false;
  sheet?: { due: bigint };

  constructor(
    pack: Pack,
    readonly wallet: string,
    readonly number: number,
    private discard: (attempt: RipAttempt) => void,
  ) {
    this.pack = { ...pack, tiers: pack.tiers.map((tier) => ({ ...tier })) };
    this.terms = packTerms(this.pack);
    this.offer = packOffer(this.pack);
  }

  /**
   * Told the Pack on screen and the wallet connected now. Anything but the press's own ends its right to pay, for good;
   * `changed` says the same Pack is still on screen for the same wallet with other terms. Once its Pack payment is on
   * its way there is nothing left to end.
   */
  select(pack?: Pack, wallet?: string): "changed" | undefined {
    if (!this.selected || this.sent) return;
    const same = pack?.code === this.pack.code && wallet === this.wallet;
    if (same && packOffer(pack) === this.offer && packTerms(pack).inStock === this.terms.inStock) return;
    this.selected = false;
    if (this.phase === "preparing") this.close();
    return same ? "changed" : undefined;
  }

  get cancelled() {
    return this.controller.signal.aborted;
  }
  get canPay() {
    return this.selected && !this.cancelled && this.phase !== "result";
  }
  approve() {
    if (!this.canPay || this.phase !== "preparing") return false;
    this.phase = "swap";
    return true;
  }
  approvePack() {
    if (!this.canPay || this.phase === "payment") return false;
    this.phase = "payment";
    return true;
  }
  /** The wallet's answer to the Pack payment is being sent: the Pack is bought as pressed, whatever the list shows next. */
  paid() {
    this.sent = true;
  }
  finish() {
    this.phase = "result";
  }
  close() {
    if (this.phase === "swap" || this.phase === "payment") return;
    if (this.phase === "preparing") this.controller.abort();
    this.discard(this);
  }
}

/**
 * What a Pack payment asks around its wallet approval. `before` throws unless the Pack may still be asked for; `after`
 * throws unless the wallet's answer may still be sent.
 */
export type PayGuard = { before: () => Promise<void>; after: () => Promise<void> };

/** The wallet asked only once the guard lets it, and whose answer is dropped when the guard no longer wants it. */
export function guarded<W extends { signTransaction: (transaction: Uint8Array) => Promise<Uint8Array> }>(
  wallet: W,
  guard: PayGuard,
): W {
  return {
    ...wallet,
    async signTransaction(transaction: Uint8Array) {
      await guard.before();
      const signed = await wallet.signTransaction(transaction);
      await guard.after();
      return signed;
    },
  };
}

export function ripPayments() {
  let number = 0;
  let current: RipAttempt | undefined;
  const listeners = new Set<() => void>();
  const publish = (attempt?: RipAttempt) => {
    current = attempt;
    for (const listener of listeners) listener();
  };
  return {
    current: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start(pack: Pack, wallet: string) {
      if (current) return;
      const attempt = new RipAttempt(pack, wallet, ++number, (closed) => {
        if (current === closed) publish();
      });
      publish(attempt);
      return attempt;
    },
  };
}
export type RipPayments = ReturnType<typeof ripPayments>;
