/**
 * A platform's call, already checked by the Worker (`worker/hooks.ts`) and passed on over the authenticated origin
 * binding. It makes no call out: Discord's address check gets its pong, and the commands that act on a call come
 * with the Community channel's adapters.
 */
export async function platformCalled(platform: string, request: Request): Promise<Response> {
  const headers = { "cache-control": "no-store" };
  // The Worker's own Next app holds this route too; only the origin, which answers nothing unauthenticated, may take
  // a call, so a path the Worker's check did not recognise never reaches an answer there.
  if (process.env.KASOR_HOST !== "origin") return new Response(null, { status: 404, headers });
  if (platform === "telegram") return Response.json({}, { headers });
  if (platform !== "discord") return new Response(null, { status: 404, headers });
  let interaction: { type?: unknown };
  try {
    interaction = await request.json();
  } catch {
    return new Response(null, { status: 400, headers });
  }
  if (interaction.type === 1) return Response.json({ type: 1 }, { headers });
  return new Response(null, { status: 404, headers });
}
