// Records a payout Kasor's operator sent (the operator board), with CHECKOUT_RECORD_KEY: the server reads the
// transaction itself. The Worker answers 404 to a visitor who asks for any `/api/internal/` route.
import { handleCheckoutPayout } from "@/server/checkout/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request) {
  return handleCheckoutPayout(request);
}
