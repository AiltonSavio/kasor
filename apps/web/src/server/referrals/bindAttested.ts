import { originServer } from "@/server/host";
import { type AttestedDraw, bindDraw } from "./bind";
import { referralStore } from "./runtime";

export const REFERRAL_BIND_PATH = "/api/internal/referral-borrow";

type Origin = { fetch(request: Request): Promise<Response> };

/**
 * Binds an attested Draw to the code the Player came with. The referrals are a file one Node server owns: the Worker
 * hands the bind to that server, and a server with the file writes it itself.
 */
export async function bindAttestedDraw(
  input: { ref: unknown; outcome: AttestedDraw },
  origin: Origin | undefined = originServer(),
): Promise<undefined | Response> {
  if (!origin) {
    bindDraw(referralStore(), input);
    return;
  }
  if (!input.ref) return;
  const answer = await origin.fetch(
    new Request(`http://origin${REFERRAL_BIND_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    }),
  );
  if (answer.status === 503 && answer.headers.get("x-kasor-held") === "1") {
    return Response.json(
      {
        ok: false,
        kind: "unavailable",
        reason: "referral-held",
        code: "ORIGIN_HELD",
        message: "Back in a moment. Please try again.",
      },
      { status: 503, headers: { "retry-after": "3", "cache-control": "no-store" } },
    );
  }
  if (!answer.ok) throw new Error(`the referral server answered ${answer.status}`);
}
