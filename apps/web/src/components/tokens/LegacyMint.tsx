import { redirect } from "next/navigation";
import { mintPath, mintProblem } from "@/lib/tokenPack/mintPath";
export function LegacyMint({
  mint,
  query,
}: {
  mint?: string;
  query: Record<string, string | string[] | undefined>;
}) {
  // A checkout riding along goes with it: the token page waits for its Pack or sends it to its Card.
  if (mint && query.token === undefined && !mintProblem({ ...query, token: mint })) {
    redirect(
      mintPath(mint, typeof query.pack === "string" ? query.pack : undefined, {
        source: query.source === "button" ? "button" : undefined,
        ref: typeof query.ref === "string" ? query.ref : undefined,
        session: typeof query.session === "string" ? query.session : undefined,
        details: query.details === "1",
      }),
    );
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
