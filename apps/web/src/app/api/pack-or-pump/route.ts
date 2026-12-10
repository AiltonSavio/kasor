// Pack or Pump's board, as the job last stored it (`PACK_OR_PUMP_FILE`). On Cloudflare the Worker passes this route to
// the Node server that runs the job (`worker/entry.ts`).
import { readFile } from "node:fs/promises";
import { boardView } from "@/server/packOrPump/board";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const file = process.env.PACK_OR_PUMP_FILE;
  const stored = file
    ? await readFile(file, "utf8")
        .then((text) => JSON.parse(text) as unknown)
        .catch(() => undefined)
    : undefined;
  return Response.json(boardView(stored, Date.now() / 1000), {
    headers: { "cache-control": "public, max-age=300" },
  });
}
