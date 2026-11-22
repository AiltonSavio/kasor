import { type AttestInput, attestDraw } from "@/server/attestor";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const input = (await request.json().catch(() => undefined)) as Partial<AttestInput> | undefined;
  if (!input?.card || !input.player || !input.principal || !input.quote) {
    return Response.json(
      {
        ok: false,
        kind: "refused",
        reason: "bad-request",
        message: "card, player, principal and quote are required",
      },
      { status: 400 },
    );
  }
  const result = await attestDraw(input as AttestInput);
  return Response.json(result, { status: result.ok ? 200 : result.kind === "unavailable" ? 503 : 422 });
}
