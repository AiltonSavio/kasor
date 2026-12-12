import { isAddress } from "@solana/kit";
import { SiteHeader } from "../SiteHeader";
import { MintStore } from "./MintStore";

export function MintPage({ query }: { query: Record<string, string | string[] | undefined> }) {
  const { token, network } = query;
  const problem =
    typeof token !== "string" ||
    ["mint", "destination", "page", "session", "coin"].some((k) => query[k] !== undefined)
      ? "Conflicting token parameters. Open a link with just one mint."
      : (network !== undefined && network !== "solana") || /^0x[0-9a-f]{40}$/i.test(token)
        ? "Unsupported network. Only Solana tokens are supported."
        : !isAddress(token)
          ? "That is not a Solana token address."
          : undefined;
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
