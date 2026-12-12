import { mintProblem } from "@/lib/tokenPack/mintPath";
import { SiteHeader } from "../SiteHeader";
import { MintStore } from "./MintStore";

export function MintPage({ query }: { query: Record<string, string | string[] | undefined> }) {
  const { token } = query;
  const problem = mintProblem(query);
  if (!problem && typeof token === "string") return <MintStore key={token} mint={token} />;
  return (
    <div className="page">
      <SiteHeader />
      <main className="tk-stage">
        <p role="alert">{problem}</p>
      </main>
    </div>
  );
}
