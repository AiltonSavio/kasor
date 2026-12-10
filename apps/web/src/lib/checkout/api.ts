/** The window's calls to Kasor's checkout API, on this same site. */
import type { DepositQuote } from "@/server/depositQuote";
import type { Waiting, WindowSession } from "./session";

type Answer = {
  status: number;
  session?: WindowSession;
  waiting?: Waiting[];
  quote?: DepositQuote;
  error?: string;
  code?: string;
};

export class CheckoutRefused extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | undefined,
  ) {
    super(message);
    this.name = "CheckoutRefused";
  }
}

async function call(path: string, body?: unknown): Promise<Answer> {
  const res = await fetch(`/api/checkout/sessions${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  const json = (await res.json().catch(() => ({}))) as Omit<Answer, "status">;
  return { status: res.status, ...json };
}

const sessionOf = (a: Answer): WindowSession => {
  if (a.session && a.status < 300) return a.session;
  throw new CheckoutRefused(a.error ?? "The checkout did not answer properly.", a.status, a.code);
};

export const checkoutApi = {
  open: async (query: { app: string; returnUrl: string; reference?: string }) =>
    sessionOf(await call("", query)),
  read: async (id: string) => sessionOf(await call(`/${id}`)),
  keep: async (id: string) => sessionOf(await call(`/${id}/keep`, {})),
  continueInto: async (id: string, into: string) => sessionOf(await call(`/${id}/continue`, { into })),
  /** 200: sold. 202: the chain does not have the sale yet; it is held and checked again on every read. */
  sold: async (id: string, signature: string) => {
    const a = await call(`/${id}/sold`, { signature });
    return { pending: a.status === 202, session: sessionOf(a) };
  },
  depositToken: async (id: string, amount: bigint): Promise<DepositQuote> => {
    const a = await call(`/${id}/deposit-token?amount=${amount}`);
    if (a.status !== 200 || !a.quote) throw new CheckoutRefused(a.error ?? "", a.status, a.code);
    return a.quote;
  },
  /** 200: the swap is recorded. 202: the chain does not have it yet; report it again. */
  swapped: async (id: string, signature: string) => {
    const a = await call(`/${id}/swapped`, { signature });
    return { pending: a.status === 202, session: sessionOf(a) };
  },
  waiting: async (id: string, wallet: string) => {
    const a = await call(`/${id}/waiting?wallet=${encodeURIComponent(wallet)}`);
    if (a.status !== 200 || !a.waiting) throw new CheckoutRefused(a.error ?? "", a.status, a.code);
    return a.waiting;
  },
};

/** Reports a sale until the chain has it: its session, sold. A refusal is thrown in Kasor's words. */
export async function reportSale(id: string, signature: string, forMs = 120_000): Promise<WindowSession> {
  const until = Date.now() + forMs;
  for (;;) {
    const answer = await checkoutApi.sold(id, signature).catch((error: unknown) => {
      if (error instanceof CheckoutRefused && error.status >= 400 && error.status < 500) throw error;
      return undefined;
    });
    if (answer && !answer.pending) return answer.session;
    if (Date.now() > until)
      throw new Error("Your sale was sent but is not confirmed yet. It will show here once it is.");
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
}

/** Reports a swap into the deposit token until the chain has it: its session, with the swap. */
export async function reportSwap(id: string, signature: string, forMs = 120_000): Promise<WindowSession> {
  const until = Date.now() + forMs;
  for (;;) {
    const answer = await checkoutApi.swapped(id, signature).catch((error: unknown) => {
      if (error instanceof CheckoutRefused && error.status >= 400 && error.status < 500) throw error;
      return undefined;
    });
    if (answer && !answer.pending) return answer.session;
    if (Date.now() > until)
      throw new Error(
        "Your swap was sent but is not confirmed yet. Check your wallet before swapping again.",
      );
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
}
