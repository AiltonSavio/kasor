// Called by our Worker when it builds the pack list (`server/stockSource.ts`): the stock readings this server serves,
// so a pack's contents and name follow the stock this server last read. The Worker answers 404 to a visitor who asks
// for any `/api/internal/` route, so only a server of ours reaches this one.
import { after } from "next/server";
import { openPacks } from "@/server/packs";
import { stockReadings } from "@/server/stockSource";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET() {
  // Building the list asks the stock keeper to read again every listed pack its reading no longer describes.
  after(() =>
    openPacks().catch((error) =>
      console.error(JSON.stringify({ level: "error", msg: "pack-list-failed", why: String(error) })),
    ),
  );
  return Response.json(stockReadings());
}
