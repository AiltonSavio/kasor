import { catalogue } from "@/server/packCatalogue";

export const dynamic = "force-dynamic";

// A visitor's report is local. Only the verified machine status updates the shared catalogue.
const reported = new Map<string, number>();
function visible(code: string, now: number) {
  const until = reported.get(code);
  if (!until) return true;
  if (now < until) return false;
  reported.delete(code);
  return true;
}

export async function GET() {
  try {
    const { packs, at } = await catalogue();
    const now = Date.now();
    const shown = packs.filter((p) => visible(p.code, now));
    const remaining = Math.max(0, 60 - Math.ceil((now - at) / 1000));
    const policy =
      shown.length === packs.length && remaining > 0
        ? `public, max-age=0, s-maxage=${remaining}, stale-while-revalidate=1`
        : "no-store";
    return Response.json({ packs: shown }, { headers: { "cache-control": policy } });
  } catch {
    return Response.json(
      { packs: [], error: "Collector Crypt's pack list could not be read." },
      { status: 502, headers: { "cache-control": "no-store" } },
    );
  }
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => undefined);
  if (typeof body?.code === "string" && /^[a-z0-9_]{1,40}$/i.test(body.code)) {
    for (const code of reported.keys()) visible(code, Date.now());
    if (reported.size < 256) reported.set(body.code, Date.now() + 60_000);
  }
  return Response.json({ ok: true }, { headers: { "cache-control": "no-store" } });
}
