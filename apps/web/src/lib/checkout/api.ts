/** The window's calls to Kasor's checkout API, on this same site. */
import type { DepositQuote } from "@/lib/checkout/session";
import type { CardOrigin, PublicSessionView, Waiting, WindowSession } from "./session";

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

/** A swap Kasor issued for a sold token checkout: the transaction to sign and its terms, in base units. */
export type IssuedSwap = {
  transaction: Uint8Array;
  quote: {
    inAmount: bigint;
    outAmount: bigint;
    minOut: bigint;
    validUntil: bigint;
    impact: number;
    feeLamports: number;
    validForSecs: number;
  };
  session: PublicSessionView;
};

type PublicAnswer = {
  status: number;
  session?: PublicSessionView;
  sessions?: PublicSessionView[];
  secret?: string;
  transaction?: string;
  quote?: Record<string, string | number>;
  error?: string;
  code?: string;
};

const publicCall = (path: string, body?: unknown) => call(path, body) as Promise<PublicAnswer>;

const refused = (a: { error?: string; status: number; code?: string }) =>
  new CheckoutRefused(a.error ?? "The checkout did not answer properly.", a.status, a.code);

const publicOf = (a: PublicAnswer): PublicSessionView => {
  if (a.session && a.status < 300) return a.session;
  throw refused(a);
};

/** A Player's own checkout for a token (ADR 0016): every change she makes carries the secret it was opened with. */
export const tokenCheckoutApi = {
  /** Opens her checkout: the secret is handed out this once and only this device keeps it. */
  open: async (
    query:
      | { wallet: string; destination: string | null }
      | { wallet: string; page: string; source: "button" | "page"; revision: number },
  ) => {
    const a = await publicCall("", "page" in query ? query : { ...query, source: "direct" });
    const session = publicOf(a);
    if (!a.secret) throw refused(a);
    return { session, secret: a.secret };
  },
  read: async (id: string) => publicOf(await publicCall(`/${id}`)),
  /** Her checkouts that hold a paid Pack and wait for a step. */
  ofWallet: async (wallet: string) => {
    const a = await publicCall(`?wallet=${encodeURIComponent(wallet)}`);
    if (a.status !== 200 || !a.sessions) throw refused(a);
    return a.sessions;
  },
  /** The token page each of her Cards was bought on, by the checkout it was bought through. */
  cards: async (wallet: string): Promise<CardOrigin[]> => {
    const res = await fetch(`/api/checkout/cards?wallet=${encodeURIComponent(wallet)}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    const a = { status: res.status, ...((await res.json().catch(() => ({}))) as { cards?: CardOrigin[] }) };
    if (a.status !== 200 || !a.cards) throw refused(a);
    return a.cards;
  },
  /** 200: sold. 202: the chain does not have the sale yet; it is held and checked again on every read. */
  sold: async (id: string, signature: string, secret: string, sellFor?: "token" | "usdc") => {
    const a = await publicCall(`/${id}/sold`, { signature, secret, sellFor });
    return { pending: a.status === 202, session: publicOf(a) };
  },
  keep: async (id: string, secret: string) => publicOf(await publicCall(`/${id}/keep`, { secret })),
  keepUsdc: async (id: string, secret: string) => publicOf(await publicCall(`/${id}/keep-usdc`, { secret })),
  /** The Card's sale and its swap as one transaction to sign; refused `SALE_SWAP_UNFIT` when they take two. */
  sellQuote: async (id: string, secret: string): Promise<IssuedSwap> =>
    issuedOf(await publicCall(`/${id}/sell-quote`, { secret })),
  /** Hands the signed sale-with-swap to Kasor, which keeps it before sending it: the session, its sale on its way. */
  sendSale: async (id: string, secret: string, signed: Uint8Array) =>
    publicOf(await publicCall(`/${id}/sell`, { secret, signedTransaction: base64Of(signed) })),
  swapQuote: async (id: string, secret: string): Promise<IssuedSwap> =>
    issuedOf(await publicCall(`/${id}/swap-quote`, { secret })),
  /** Hands the signed swap to Kasor, which keeps it before sending it: the session, its swap on its way. */
  sendSwap: async (id: string, secret: string, signed: Uint8Array) =>
    publicOf(await publicCall(`/${id}/swap`, { secret, signedTransaction: base64Of(signed) })),
};

const base64Of = (bytes: Uint8Array) => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
};

/** A transaction Kasor built for the wallet to sign, with its terms. */
function issuedOf(a: PublicAnswer): IssuedSwap {
  const session = publicOf(a);
  const q = a.quote;
  if (!a.transaction || !q) throw refused(a);
  return {
    transaction: Uint8Array.from(atob(a.transaction), (c) => c.charCodeAt(0)),
    quote: {
      inAmount: BigInt(q.inAmount ?? 0),
      outAmount: BigInt(q.outAmount ?? 0),
      minOut: BigInt(q.minOut ?? 0),
      validUntil: BigInt(q.validUntil ?? 0),
      impact: Number(q.impact ?? 0),
      validForSecs: Number(q.validForSecs ?? 0),
      feeLamports: Number(q.feeLamports),
    },
    session,
  };
}

/**
 * Reports a transaction the server reads from the chain until the chain has it: the session it changed. A refusal (4xx)
 * ends it; a busy server or a pending answer is asked again every 3 s, until `unconfirmed` is said.
 */
export async function reportUntilSeen<S>(
  ask: () => Promise<{ session: S; pending: boolean }>,
  unconfirmed: string,
  forMs: number,
): Promise<S> {
  const until = Date.now() + forMs;
  for (;;) {
    const answer = await ask().catch((error: unknown) => {
      if (error instanceof CheckoutRefused && error.status >= 400 && error.status < 500) throw error;
      return undefined;
    });
    if (answer && !answer.pending) return answer.session;
    if (Date.now() > until) throw new Error(unconfirmed);
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
}

/** Reports a sale until the chain has it: its session, sold. */
export const reportSale = (id: string, signature: string, forMs = 120_000) =>
  reportUntilSeen(
    () => checkoutApi.sold(id, signature),
    "Your sale was sent but is not confirmed yet. It will show here once it is.",
    forMs,
  );

/** Reports a swap into the deposit token until the chain has it: its session, with the swap. */
export const reportSwap = (id: string, signature: string, forMs = 120_000) =>
  reportUntilSeen(
    () => checkoutApi.swapped(id, signature),
    "Your swap was sent but is not confirmed yet. Check your wallet before swapping again.",
    forMs,
  );
