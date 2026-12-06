import { NETWORK } from "@/lib/config";
import { answerWorld } from "@/server/worldAnswer";
import { loadWorldMarkets, readWorldResult } from "@/server/worldSource";

export async function GET(request: Request) {
  try {
    const body = await answerWorld(new URL(request.url), {
      network: NETWORK,
      load: () => loadWorldMarkets(),
      read: (id) => readWorldResult(id),
    });
    return Response.json(body, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json(
      { error: "The World preview could not be read." },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }
}
