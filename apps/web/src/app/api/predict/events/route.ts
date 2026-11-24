import { loadFeed } from "@/server/predictFeed";

export const dynamic = "force-dynamic";

/** The sports and crypto events the Predictions tab chooses from: read from the market API at most once a minute. */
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
