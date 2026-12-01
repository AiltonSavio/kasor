import { revalidateTag } from "next/cache";
import { PACK_LIST_TAG } from "@/server/packCatalogue";
import { currentPacks, markEmpty } from "@/server/packs";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return Response.json({ packs: await currentPacks() });
  } catch {
    return Response.json(
      { packs: [], error: "Collector Crypt's pack list could not be read." },
      { status: 502 },
    );
  }
}

/** The app reports a machine that turned out empty at rip time, so the next list leaves it out. */
export async function POST(request: Request) {
  const { code } = ((await request.json().catch(() => ({}))) as { code?: string }) ?? {};
  if (typeof code === "string" && code.length < 64) {
    markEmpty(code);
    // the main page's cached list too, at once: the next first HTML must not offer it
    revalidateTag(PACK_LIST_TAG, { expire: 0 });
  }
  return Response.json({ ok: true });
}
