import { NETWORK } from "@/lib/config";
import { KASOR_SITE, llmsTxt } from "@/lib/developers/checkoutGuide";

export const dynamic = "force-static";

export function GET() {
  return new Response(llmsTxt(KASOR_SITE[NETWORK]), {
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}
