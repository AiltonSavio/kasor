/** The window's calls to Kasor's checkout API, on this same site. */

export type CheckoutTheme = { accent: string; background: string; text: string };
export type CheckoutCard = { address: string; name: string; imageUrl: string | null };
export type SessionState = "opened" | "paid" | "revealed" | "sold" | "kept" | "abandoned";

export type WindowSession = {
  id: string;
  state: SessionState;
  app: { id: string; name: string; theme: CheckoutTheme };
  packs: string[];
  alwaysSell: boolean;
  returnUrl: string;
  wallet?: string;
  pack?: { code: string; price?: string; signature: string | null };
  card?: CheckoutCard;
  sale?: { signature: string; amount: string };
  salePending?: string;
  continuedIn?: string;
};

export type Waiting = { id: string; state: "paid" | "revealed"; card?: CheckoutCard };

type Answer = {
  status: number;
  session?: WindowSession;
  waiting?: Waiting[];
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
  waiting: async (id: string, wallet: string) => {
    const a = await call(`/${id}/waiting?wallet=${encodeURIComponent(wallet)}`);
    if (a.status !== 200 || !a.waiting) throw new CheckoutRefused(a.error ?? "", a.status, a.code);
    return a.waiting;
  },
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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
    await sleep(3000);
  }
}
