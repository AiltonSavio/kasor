import { splitReads } from "@/server/packSplit/runtime";

export const dynamic = "force-dynamic";

/** The splits filling on a pack. */
export async function GET(request: Request) {
  const machine = new URL(request.url).searchParams.get("machine");
  const reads = splitReads();
  if (!reads) return Response.json({ splits: [] }, { status: 503 });
  if (!machine || machine.length > 64)
    return Response.json({ error: "machine is required" }, { status: 400 });
  return Response.json({ splits: await reads.open(machine) });
}
