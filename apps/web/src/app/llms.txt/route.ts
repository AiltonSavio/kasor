import { llmsTxt, siteOf } from "@/lib/developers/checkoutGuide";

export function GET(request: Request) {
  return new Response(llmsTxt(siteOf(request.headers, request.url)), {
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}
