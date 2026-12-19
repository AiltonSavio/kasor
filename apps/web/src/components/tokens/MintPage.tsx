import { mintProblem } from "@/lib/tokenPack/mintPath";
import { SiteHeader } from "../SiteHeader";
import { NotAMint } from "./MintHeader";
import { MintStore } from "./MintStore";

export function MintPage({ query }: { query: Record<string, string | string[] | undefined> }) {
  const { token } = query;
  const problem = mintProblem(query);
  if (!problem && typeof token === "string") return <MintStore key={token} mint={token} />;
  return (
    <div className="page mint-store">
      <SiteHeader />
      <main className="tk-stage">
        <NotAMint reason={problem ?? "That is not a Solana token address."} />
      </main>
    </div>
  );
}
