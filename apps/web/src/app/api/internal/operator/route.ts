// The operator board's view of this server, with CHECKOUT_RECORD_KEY: every paid pack and the door it came through,
// every token page, and the switch that turns one off. The Worker answers 404 to a visitor who asks for any
// `/api/internal/` route.
import { handleOperator } from "@/server/checkout/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return handleOperator(request);
}

export function POST(request: Request) {
  return handleOperator(request);
}
