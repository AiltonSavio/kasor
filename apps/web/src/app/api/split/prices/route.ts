import { splitReads } from "@/server/packSplit/runtime";
import { publicJson } from "@/server/publicCache";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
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
  return publicJson(
    { questions, available: true, ...(stock ? { stock } : {}) },
    questions.length && stock ? 60 : 0,
  );
}
