/**
 * The demo app's server half, on Kasor's own site (`/developers/checkout/demo`): it opens sessions and claims them with
 * the demo app's key, as an integrating app's server does, through the checkout's routes in this same process. Its
 * balance lives in the visitor's browser; this side only says what a claim verified.
 */
import { demoLook, readSwitches } from "@/lib/checkout/demoLook";
import type { Deposit, RehearsedSwap } from "@/lib/checkout/session";
import { depositOf } from "@/lib/checkout/swapMode";

const SESSION_ID = /^[0-9a-f]{32}$/;

type Checkout = { handle: (request: Request) => Promise<Response> };

const json = (status: number, body: unknown) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });

export function createDemoRoutes(deps: { checkout: Checkout; app: string; key: string | undefined }) {
  const ask = (from: Request, path: string, body: unknown) => {
    const headers = new Headers(from.headers);
    headers.delete("content-length");
    headers.set("content-type", "application/json");
    headers.set("authorization", `Bearer ${deps.key}`);
    const url = new URL(`/api/checkout/sessions${path}`, from.url);
    return deps.checkout.handle(new Request(url, { method: "POST", headers, body: JSON.stringify(body) }));
  };
  const read = async (request: Request) =>
    (await request.json().catch(() => ({}))) as { returnUrl?: unknown; session?: unknown; look?: unknown };

  async function open(request: Request): Promise<Response> {
    const { returnUrl, look } = await read(request);
    const res = await ask(request, "", {
      app: deps.app,
      returnUrl,
      reference: "demo",
      look: demoLook(readSwitches(look)),
    });
    const answer = (await res.json()) as { session?: { id: string }; error?: string; code?: string };
    return answer.session
      ? json(200, { session: answer.session.id })
      : json(res.status, { error: answer.error ?? "The checkout did not open.", code: answer.code });
  }

  async function credit(request: Request): Promise<Response> {
    const { session } = await read(request);
    if (typeof session !== "string" || !SESSION_ID.test(session))
      return json(400, { error: "That is not a checkout session." });
    const res = await ask(request, `/${session}/claim`, {});
    const answer = (await res.json()) as {
      receipt?: {
        state: string;
        swapUnverified?: true;
        swap?: Deposit | null;
        rehearsedSwap?: RehearsedSwap;
        sale: { amount: string } | null;
      };
      error?: string;
    };
    if (!answer.receipt) return json(res.status, { error: answer.error ?? "The checkout did not answer." });
    if (answer.receipt.swapUnverified)
      return json(200, { state: answer.receipt.state, credited: "0", swapUnverified: true });
    const credited = res.ok && answer.receipt.state === "sold" ? (answer.receipt.sale?.amount ?? "0") : "0";
    return json(200, {
      state: answer.receipt.state,
      credited,
      deposit: credited !== "0" ? depositOf(answer.receipt) : undefined,
    });
  }

  return {
    async handle(request: Request): Promise<Response> {
      if (!deps.key)
        return json(503, { error: "The demo app is not set up on this server.", code: "DEMO_OFF" });
      const action = new URL(request.url).pathname.split("/")[4];
      if (request.method === "POST" && action === "session") return open(request);
      if (request.method === "POST" && action === "credit") return credit(request);
      return json(404, { error: "Not found." });
    },
  };
}
