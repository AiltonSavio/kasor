import { splitReads } from "@/server/packSplit/runtime";

export const dynamic = "force-dynamic";

/** A pack's split questions at today's prices, each answer with its share of the pack's recent pulls. */
export async function GET(request: Request) {
  const machine = new URL(request.url).searchParams.get("machine");
  const reads = splitReads();
  if (!reads) return Response.json({ questions: [], available: false }, { status: 503 });
  if (!machine || machine.length > 64)
    return Response.json({ error: "machine is required" }, { status: 400 });
  return Response.json({ questions: await reads.prices(machine), available: true });
}
