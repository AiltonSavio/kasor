import { redirect } from "next/navigation";
import { Suspense } from "react";
import { TokenCheckout } from "./TokenCheckout";
export function LegacyMint({
  mint,
  query,
}: {
  mint?: string;
  query: Record<string, string | string[] | undefined>;
}) {
  if (
    mint &&
    (query.network === undefined || query.network === "solana") &&
    !["mint", "token", "destination", "page", "coin"].some((key) => query[key] !== undefined)
  ) {
    if (query.session !== undefined) {
      if (typeof query.session === "string" && /^[a-f0-9]{32}$/.test(query.session))
        return (
          <Suspense>
            <TokenCheckout key={query.session} mint={mint} code="" />
          </Suspense>
        );
      return <Unavailable />;
    }
    const target = new URLSearchParams({ token: mint });
    if (typeof query.pack === "string") target.set("pack", query.pack);
    if (query.source === "button") target.set("source", "button");
    if (typeof query.ref === "string") target.set("ref", query.ref);
    redirect(`/?${target}`);
  }
  return <Unavailable />;
}
function Unavailable() {
  return (
    <main className="page">
      <h1>Page unavailable</h1>
      <p>Check the community link. Your paid Packs are still in Your Cards.</p>
      <a href="/cards">Your Cards</a>
    </main>
  );
}
