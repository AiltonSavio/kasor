import { NETWORK } from "@/lib/config";
import { networkHides } from "@/lib/hidden";
import { splitPrices } from "@/server/packSplit/runtime";
import { publicJson, splitPriceLifetime } from "@/server/publicCache";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (networkHides(NETWORK, "split")) return new Response(null, { status: 404 });
  const machine = new URL(request.url).searchParams.get("machine");
  if (!machine || machine.length > 64)
    return Response.json(
      { error: "machine is required" },
      { status: 400, headers: { "cache-control": "no-store" } },
    );
  const quote = await splitPrices(machine);
  if (!quote)
    return Response.json(
      { questions: [], available: false },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  const { questions, stock, open } = quote;
  const body = { questions, available: open, ...(stock ? { stock } : {}) };
  return publicJson(body, splitPriceLifetime(body));
}
