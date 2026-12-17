import { redirect } from "next/navigation";
import { isCheckoutId, mintPath } from "@/lib/tokenPack/mintPath";

/**
 * The old checkout page's address. A Pack is ripped on the token page now: an old link opens it with the Pack chosen,
 * and a checkout riding along waits there for its Pack or goes on to its Card's screen.
 */
export default async function Page({
  params,
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
  params: Promise<{ mint: string; code: string }>;
}) {
  const { mint, code } = await params;
  const { source, session, ref } = await searchParams;
  redirect(
    mintPath(mint, code, {
      source: source === "button" ? "button" : undefined,
      session: isCheckoutId(session) ? session : undefined,
      ref: typeof ref === "string" ? ref : undefined,
    }),
  );
}
