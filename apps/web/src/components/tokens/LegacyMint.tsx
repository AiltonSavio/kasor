import { redirect } from "next/navigation";
import { mintProblem } from "@/lib/tokenPack/mintPath";
export function LegacyMint({
  mint,
  query,
}: {
  mint?: string;
  query: Record<string, string | string[] | undefined>;
}) {
  // A checkout riding along goes with it: the token page waits for its Pack or sends it to its Card.
  if (mint && query.token === undefined && !mintProblem({ ...query, token: mint })) {
    const target = new URLSearchParams({ token: mint });
    if (typeof query.pack === "string") target.set("pack", query.pack);
    if (query.source === "button") target.set("source", "button");
    if (typeof query.ref === "string") target.set("ref", query.ref);
    if (typeof query.session === "string") target.set("session", query.session);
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
