import { NETWORK } from "@/lib/config";
import { KASOR_SITE } from "@/lib/developers/checkoutGuide";
import { PACKAGE_FILES, PACKAGE_LICENSE } from "@/lib/developers/packageSource";
import { DEVELOPERS_CHECKOUT } from "@/lib/routes";

export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return Object.keys(PACKAGE_FILES).map((file) => ({ file }));
}

/** The checkout package's source, to copy into an app while the package is not on npm. */
export async function GET(_: Request, { params }: { params: Promise<{ file: string }> }) {
  const text = PACKAGE_FILES[(await params).file];
  if (text === undefined) return new Response("Not found", { status: 404 });
  const head = `/* @kasor/checkout, from ${KASOR_SITE[NETWORK]}${DEVELOPERS_CHECKOUT}\n\n${PACKAGE_LICENSE}*/\n`;
  return new Response(head + text, { headers: { "content-type": "text/plain; charset=utf-8" } });
}
