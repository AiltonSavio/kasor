/**
 * The demo perps app's server. It holds one pretend account, opens checkout sessions with the app's key, and credits a
 * session only when Kasor lets it claim it: by the sale Kasor verified on chain, once, never by what the window said.
 */

import { readLook } from "@kasor/checkout";
import { lookOf, readSwitches } from "./look";

const START_BALANCE = 1_000_000_000n;
const ACCOUNT = "demo-account";

export type DemoConfig = {
  kasorUrl: string;
  app: string;
  key: string;
  returnUrl: string;
  /** The app's logo as a data URL: a still PNG, WebP or JPEG of at most 64 KiB. */
  logo: string;
  fetch?: typeof globalThis.fetch;
};

type Receipt = {
  swapUnverified?: true;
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

  /** Opens a session in the look the page's switches set, checked here as Kasor will check it. */
  async function open(switches: unknown): Promise<Response> {
    const read = readLook(lookOf(readSwitches(switches), config.logo));
    if (!read.ok) return json(500, { error: read.error });
    const res = await kasor("", {
      app: config.app,
      returnUrl: config.returnUrl,
      reference: ACCOUNT,
      look: read.look,
    });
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
    if (answer.receipt.swapUnverified)
      return json(200, {
        state: answer.receipt.state,
        credited: "0",
        swapUnverified: true,
        balance: String(balance),
      });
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
      if (pathname === "/api/session") {
        const body = (await request.json().catch(() => ({}))) as { look?: unknown };
        return open(body.look);
      }
      if (pathname === "/api/credit") {
        const body = (await request.json().catch(() => ({}))) as { session?: unknown };
        return credit(body.session);
      }
      return undefined;
    },
  };
}
