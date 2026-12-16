import { NETWORK } from "@/lib/config";
import { checkoutGuideMarkdown, siteOf } from "@/lib/developers/checkoutGuide";
import { networkHides } from "@/lib/hidden";

export function GET(request: Request) {
  if (networkHides(NETWORK, "checkout")) return new Response(null, { status: 404 });
  return new Response(checkoutGuideMarkdown(siteOf(request.headers, request.url)), {
    headers: { "content-type": "text/markdown; charset=utf-8" },
  });
}
