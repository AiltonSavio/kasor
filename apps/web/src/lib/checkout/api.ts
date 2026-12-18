/** The window's calls to Kasor's checkout API, on this same site. */
import type { DepositQuote } from "@/lib/checkout/session";
import { duringSwitch } from "../originWait";
import type { CardOrigin, PublicSessionView, Waiting, WindowSession } from "./session";

type Answer<Q = DepositQuote> = {
  status: number;
  session?: WindowSession;
  waiting?: Waiting[];
  quote?: Q;
  error?: string;
  code?: string;
  solNeedLamports?: number;
  transaction?: string;
  approvalId?: string;
  sellFor?: "token" | "usdc";
};

export class CheckoutRefused extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | undefined,
    readonly solNeedLamports?: number,
  ) {
    super(message);
    this.name = "CheckoutRefused";
  }
}

/** Only a missing, expired or forbidden session releases its cached wait. */
export function sessionRefused(error: unknown): error is CheckoutRefused {
  return error instanceof CheckoutRefused && [403, 404, 410].includes(error.status);
}

async function call<Q = DepositQuote>(path: string, body?: unknown): Promise<Answer<Q>> {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  return duringSwitch(async () => {
    const res = await fetch(`/api/checkout/sessions${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        "content-type": "application/json",
        ...(path.endsWith("-quote") ? { "x-kasor-approval": "1" } : {}),
      },
      body: payload,
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    const json = (await res.json().catch(() => ({}))) as Omit<Answer<Q>, "status">;
    return { ...json, status: res.status };
  }, body === undefined);
}

const sessionOf = (a: Answer, id?: string): WindowSession => {
  if (id && a.session && a.session.id !== id)
    throw Error("The server returned a different checkout. Check again.");
  if (a.session && a.status < 300) return a.session;
  throw refused(a);
};

export const checkoutApi = {
  open: async (query: { app: string; returnUrl: string; reference?: string }) =>
    sessionOf(await call("", query)),
  read: async (id: string) => sessionOf(await call(`/${id}`), id),
  keep: async (id: string) => sessionOf(await call(`/${id}/keep`, {}), id),
  continueInto: async (id: string, into: string) => sessionOf(await call(`/${id}/continue`, { into })),
  /** 200: sold. 202: the chain does not have the sale yet; it is held and checked again on every read. */
  sold: async (id: string, signature: string) => {
    const a = await call(`/${id}/sold`, { signature });
    return { pending: a.status === 202, session: sessionOf(a, id) };
  },
  depositToken: async (id: string, amount: bigint): Promise<DepositQuote> => {
    const a = await call(`/${id}/deposit-token?amount=${amount}`);
    if (a.status !== 200 || !a.quote) throw new CheckoutRefused(a.error ?? "", a.status, a.code);
    return a.quote;
  },
  sellQuote: async (id: string, sellFor: "token" | "usdc", approvalId?: string) =>
    appIssue(id, "sell-quote", { sellFor, approvalId }),
  cancelApproval: async (id: string, approvalId?: string) => cancel(id, approvalId),
  swapQuote: async (id: string, approvalId?: string) => appIssue(id, "swap-quote", { approvalId }),
  sendSale: async (id: string, signed: Uint8Array, approvalId?: string) =>
    sessionOf(await call(`/${id}/sell`, { approvalId, signedTransaction: base64Of(signed) }), id),
  sendSwap: async (id: string, signed: Uint8Array, approvalId?: string) =>
    sessionOf(await call(`/${id}/swap`, { approvalId, signedTransaction: base64Of(signed) }), id),
  waiting: async (id: string, wallet: string) => {
    const a = await call(`/${id}/waiting?wallet=${encodeURIComponent(wallet)}`);
    if (a.status !== 200 || !a.waiting) throw new CheckoutRefused(a.error ?? "", a.status, a.code);
    return a.waiting;
  },
};

/** A swap Kasor issued for a sold token checkout: the transaction to sign and its terms, in base units. */
export type IssuedSwap<S = PublicSessionView> = {
  approvalId?: string;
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
  session: S;
};

type PublicAnswer = {
  status: number;
  session?: PublicSessionView;
  sessions?: PublicSessionView[];
  secret?: string;
  transaction?: string;
  approvalId?: string;
  quote?: Record<string, string | number>;
  error?: string;
  code?: string;
};

const publicCall = (path: string, body?: unknown) => call(path, body) as Promise<PublicAnswer>;

const refused = (a: { error?: string; status: number; code?: string; solNeedLamports?: number }) =>
  new CheckoutRefused(
    a.error ?? "The checkout did not answer properly.",
    a.status,
    a.code,
    a.solNeedLamports,
  );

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
  cancelApproval: async (id: string, secret: string, approvalId?: string) => cancel(id, approvalId, secret),
  /** The Card's sale and its swap as one transaction to sign; refused `SALE_SWAP_UNFIT` when they take two. */
  sellQuote: async (id: string, secret: string, approvalId?: string): Promise<IssuedSwap> =>
    issuedOf(await publicCall(`/${id}/sell-quote`, { secret, approvalId })),
  /** Hands the signed sale-with-swap to Kasor, which keeps it before sending it: the session, its sale on its way. */
  sendSale: async (id: string, secret: string, signed: Uint8Array, approvalId?: string) =>
    publicOf(await publicCall(`/${id}/sell`, { secret, approvalId, signedTransaction: base64Of(signed) })),
  swapQuote: async (id: string, secret: string, approvalId?: string): Promise<IssuedSwap> =>
    issuedOf(await publicCall(`/${id}/swap-quote`, { secret, approvalId })),
  /** Hands the signed swap to Kasor, which keeps it before sending it: the session, its swap on its way. */
  sendSwap: async (id: string, secret: string, signed: Uint8Array, approvalId?: string) =>
    publicOf(await publicCall(`/${id}/swap`, { secret, approvalId, signedTransaction: base64Of(signed) })),
};

const base64Of = (bytes: Uint8Array) => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
};

/** A transaction Kasor built for the wallet to sign, with its terms. */
function issuedOf(a: PublicAnswer): IssuedSwap {
  return decodeIssue(a, publicOf(a));
}
export type AppIssue = IssuedSwap<WindowSession> & { solNeedLamports: number; sellFor?: "token" | "usdc" };
async function appIssue(id: string, action: "sell-quote" | "swap-quote", body: object): Promise<AppIssue> {
  const a = await call<PublicAnswer["quote"]>(`/${id}/${action}`, body);
  if (
    !a.session ||
    a.status !== 200 ||
    a.solNeedLamports === undefined ||
    !Number.isSafeInteger(a.solNeedLamports) ||
    a.solNeedLamports < 0 ||
    !a.quote?.minOut
  )
    throw refused(a);
  return { ...decodeIssue(a, a.session), sellFor: a.sellFor, solNeedLamports: a.solNeedLamports };
}
function decodeIssue<S>(
  a: Pick<PublicAnswer, "quote" | "approvalId" | "transaction" | "status" | "error" | "code">,
  session: S,
): IssuedSwap<S> {
  const q = a.quote;
  if (!a.transaction || !q) throw refused(a);
  return {
    approvalId: a.approvalId,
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

async function cancel(id: string, approvalId?: string, secret?: string) {
  if (approvalId === undefined) return;
  const answer = await call(`/${id}/cancel-approval`, { approvalId, secret });
  if (answer.status !== 200) throw refused(answer);
}
