import { NETWORK } from "@/lib/config";
import { siteOf } from "@/lib/developers/checkoutGuide";
import { PACKAGE_FILES, PACKAGE_LICENSE } from "@/lib/developers/packageSource";
import { networkHides } from "@/lib/hidden";
import { DEVELOPERS_CHECKOUT } from "@/lib/routes";

/** The checkout package's source, to copy into an app while the package is not on npm. */
export async function GET(request: Request, { params }: { params: Promise<{ file: string }> }) {
  if (networkHides(NETWORK, "checkout")) return new Response(null, { status: 404 });
  const text = PACKAGE_FILES[(await params).file];
  if (text === undefined) return new Response("Not found", { status: 404 });
  const head = `/* @kasor/checkout, from ${siteOf(request.headers, request.url)}${DEVELOPERS_CHECKOUT}\n\n${PACKAGE_LICENSE}*/\n`;
  return new Response(head + text, { headers: { "content-type": "text/plain; charset=utf-8" } });
}
