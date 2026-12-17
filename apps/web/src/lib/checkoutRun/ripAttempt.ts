import type { Pack } from "../packs";
import { packTerms } from "../ripAgain";

/** One tap owns the checkout until it hands off to the Card or the buyer closes its result. */
export class RipAttempt {
  readonly pack: Pack;
  readonly terms: ReturnType<typeof packTerms>;
  readonly controller = new AbortController();
  private phase: "preparing" | "swap" | "payment" | "result" = "preparing";
  private selected = true;
  sheet?: { due: bigint; whole: boolean };

  constructor(
    pack: Pack,
    readonly number: number,
    private discard: (attempt: RipAttempt) => void,
  ) {
    this.pack = { ...pack, tiers: pack.tiers.map((tier) => ({ ...tier })) };
    this.terms = packTerms(this.pack);
  }

  select(pack?: Pack) {
    if (
      pack?.code === this.pack.code &&
      pack.price === this.pack.price &&
      packTerms(pack).inStock === this.terms.inStock
    )
      return;
    this.selected = false;
    if (this.phase === "preparing") this.close();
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
  finish() {
    this.phase = "result";
  }
  close() {
    if (this.phase === "swap" || this.phase === "payment") return;
    if (this.phase === "preparing") this.controller.abort();
    this.discard(this);
  }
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
    start(pack: Pack) {
      if (current) return;
      const attempt = new RipAttempt(pack, ++number, (closed) => {
        if (current === closed) publish();
      });
      publish(attempt);
      return attempt;
    },
  };
}
export type RipPayments = ReturnType<typeof ripPayments>;
