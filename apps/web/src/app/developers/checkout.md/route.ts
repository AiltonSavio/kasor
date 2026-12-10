import { checkoutGuideMarkdown, siteOf } from "@/lib/developers/checkoutGuide";

export function GET(request: Request) {
  return new Response(checkoutGuideMarkdown(siteOf(request.headers, request.url)), {
    headers: { "content-type": "text/markdown; charset=utf-8" },
  });
}
