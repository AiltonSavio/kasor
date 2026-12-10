// The checkout's fee record for Kasor's operator (`scripts/checkout-fees.ts`), read with CHECKOUT_RECORD_KEY. The Worker
// answers 404 to a visitor who asks for any `/api/internal/` route.
import { handleCheckoutRecord } from "@/server/checkout/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return handleCheckoutRecord(request);
}
