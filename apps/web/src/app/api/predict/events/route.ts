import { loadFeed } from "@/server/predictFeed";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return Response.json(await loadFeed());
  } catch {
    return Response.json(
      { fetchedAt: 0, events: [], error: "The markets could not be read." },
      { status: 502 },
    );
  }
}
