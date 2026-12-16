import { NETWORK } from "@/lib/config";
import { networkHides } from "@/lib/hidden";
import { splitReads } from "@/server/packSplit/runtime";
import { publicJson, splitPriceLifetime } from "@/server/publicCache";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (networkHides(NETWORK, "split")) return new Response(null, { status: 404 });
  const machine = new URL(request.url).searchParams.get("machine");
  const reads = splitReads();
  if (!reads)
    return Response.json(
      { questions: [], available: false },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  if (!machine || machine.length > 64)
    return Response.json(
      { error: "machine is required" },
      { status: 400, headers: { "cache-control": "no-store" } },
    );
  const [questions, stock] = await Promise.all([reads.prices(machine), reads.stock(machine)]);
  const body = { questions, available: true, ...(stock ? { stock } : {}) };
  return publicJson(body, splitPriceLifetime(body));
}
