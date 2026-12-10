import { NETWORK } from "@/lib/config";
import { checkoutGuideMarkdown, KASOR_SITE } from "@/lib/developers/checkoutGuide";

export const dynamic = "force-static";

export function GET() {
  return new Response(checkoutGuideMarkdown(KASOR_SITE[NETWORK]), {
    headers: { "content-type": "text/markdown; charset=utf-8" },
  });
}
