/**
 * The demo perps app's server. It holds one pretend account, opens checkout sessions with the app's key, and credits a
 * session only when Kasor lets it claim it: by the sale Kasor verified on chain, once, never by what the window said.
 */

const START_BALANCE = 1_000_000_000n;
const ACCOUNT = "demo-account";

export type DemoConfig = {
  kasorUrl: string;
  app: string;
  key: string;
  returnUrl: string;
  fetch?: typeof globalThis.fetch;
};

type Receipt = {
  deposit?: import("@kasor/checkout").Deposit;
  state: string;
  sale: { amount: string } | null;
};

const json = (status: number, body: unknown) => Response.json(body, { status });

export function createDemoServer(config: DemoConfig) {
  const fetch = config.fetch ?? globalThis.fetch;
  let balance = START_BALANCE;
  const kasor = (path: string, body?: unknown) =>
    fetch(`${config.kasorUrl}/api/checkout/sessions${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${config.key}` },
      body: JSON.stringify(body ?? {}),
    });

  async function open(): Promise<Response> {
    const res = await kasor("", { app: config.app, returnUrl: config.returnUrl, reference: ACCOUNT });
    const answer = (await res.json()) as { session?: { id: string }; error?: string };
    if (!res.ok || !answer.session)
      return json(502, { error: answer.error ?? "Kasor did not open a session." });
    return json(200, { session: answer.session.id });
  }

  async function credit(session: unknown): Promise<Response> {
    if (typeof session !== "string" || !/^[\w-]{1,64}$/.test(session))
      return json(400, { error: "no session" });
    const res = await kasor(`/${session}/claim`);
    const answer = (await res.json()) as { receipt?: Receipt; error?: string };
    if (!answer.receipt) return json(502, { error: answer.error ?? "Kasor did not answer." });
    const credited =
      res.ok && answer.receipt.state === "sold" ? BigInt(answer.receipt.sale?.amount ?? "0") : 0n;
    balance += credited;
    return json(200, {
      state: answer.receipt.state,
      credited: String(credited),
      deposit: credited > 0n ? answer.receipt.deposit : undefined,
      balance: String(balance),
    });
  }

  return {
    /** Answers the demo's own API; undefined for anything else, which Vite serves. */
    async handle(request: Request): Promise<Response | undefined> {
      const { pathname } = new URL(request.url);
      if (request.method === "GET" && pathname === "/api/config")
        return json(200, { kasorUrl: config.kasorUrl, balance: String(balance) });
      if (request.method !== "POST") return undefined;
      if (pathname === "/api/session") return open();
      if (pathname === "/api/credit") {
        const body = (await request.json().catch(() => ({}))) as { session?: unknown };
        return credit(body.session);
      }
      return undefined;
    },
  };
}
