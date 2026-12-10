import { handleCheckout } from "@/server/checkout/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handleCheckout;
export const POST = handleCheckout;
