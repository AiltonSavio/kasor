import { splitReads } from "@/server/packSplit/runtime";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const machine = new URL(request.url).searchParams.get("machine");
  const reads = splitReads();
  if (!reads) return Response.json({ questions: [], available: false }, { status: 503 });
  if (!machine || machine.length > 64)
    return Response.json({ error: "machine is required" }, { status: 400 });
  const [questions, stock] = await Promise.all([reads.prices(machine), reads.stock(machine)]);
  return Response.json({ questions, available: true, ...(stock ? { stock } : {}) });
}
