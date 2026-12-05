import { after } from "next/server";
import { forgetEmptyPack } from "@/server/packCatalogue";
import { currentPacks } from "@/server/packs";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return Response.json({ packs: await currentPacks({ background: (work) => after(() => work) }) });
  } catch {
    return Response.json(
      { packs: [], error: "Collector Crypt's pack list could not be read." },
      { status: 502 },
    );
  }
}

export async function POST(request: Request) {
  const { code } = ((await request.json().catch(() => ({}))) as { code?: string }) ?? {};
  if (typeof code === "string" && code.length < 64) forgetEmptyPack(code);
  return Response.json({ ok: true });
}
