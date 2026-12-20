"use client";

import { useQuery } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { InPlace } from "@/components/InPlace";
import { useMyTokens } from "@/lib/data/myTokens";
import { claimedTokensRead } from "@/lib/data/tokenPacks";
import { MY_TOKENS, tokensPath } from "@/lib/routes";
import { CLAIMED_SORTS, type ClaimedSort } from "@/lib/tokenPack/claimed";
import { Button } from "../Button";
import { useViewer } from "../useViewer";
import { useWallet } from "../WalletContext";
import { CoinGeckoLink } from "./CoinGeckoLink";
import { MyTokensView } from "./MyTokensView";
import { TokenFrame as Frame } from "./TokenFrame";
import { TokensHead, type TokensOrder, TokensTable, TokensTableSkeleton } from "./TokensView";

const sortOf = (words: string | null): ClaimedSort => CLAIMED_SORTS.find((sort) => sort === words) ?? "hot";

/** The tokens the connected wallet holds, under the Tokens page's title, with Mine chosen in its order control. */
function MyTokens({ onSort }: { onSort: (sort: ClaimedSort) => void }) {
  const { openConnect } = useWallet();
  // While the remembered wallet comes back its address is already known, and the read needs only an address.
  const list = useMyTokens(useViewer());
  return (
    <section
      className="tk-claimed"
      aria-labelledby="tk-claimed-title"
      aria-busy={list.kind === "reading"}
      data-layout="mine"
    >
      <TokensHead order="mine" onSort={onSort} onMine={() => undefined} as="h1" />
      <MyTokensView list={list} onConnect={openConnect} />
    </section>
  );
}

/**
 * Kasor's tokens, twelve a page in an order, or only the ones the connected wallet holds; the order and the page stay in
 * the address, so a page can be shared.
 */
export function TokensScreen() {
  const router = useRouter();
  const params = useSearchParams();
  return (
    <TokensPage
      order={params.get("show") === "mine" ? "mine" : sortOf(params.get("sort"))}
      page={Number(params.get("page") ?? 1)}
      onOrder={(next) => router.replace(next === "mine" ? MY_TOKENS : tokensPath(next, 1), { scroll: false })}
    />
  );
}

/** The Tokens page for one order and page, whatever names them: the address, or a fixture. */
export function TokensPage({
  order,
  page,
  onOrder,
}: {
  order: TokensOrder;
  page: number;
  onOrder: (order: TokensOrder) => void;
}) {
  const tokens = useQuery(claimedTokensRead());
  const onMine = () => onOrder("mine");
  return (
    <Frame>
      <div className="tk-tokens">
        {order === "mine" ? (
          <MyTokens onSort={onOrder} />
        ) : tokens.data ? (
          <TokensTable tokens={tokens.data} sort={order} page={page} onSort={onOrder} onMine={onMine} />
        ) : tokens.isError ? (
          <section className="tk-claimed" aria-labelledby="tk-claimed-title">
            <TokensHead order={order} onSort={onOrder} onMine={onMine} as="h1" />
            <div className="tk-claimed-away">
              <InPlace because="screen">{"The list of tokens can't be read right now."}</InPlace>
              <Button variant="secondary" onClick={() => void tokens.refetch()}>
                Try again
              </Button>
            </div>
          </section>
        ) : (
          <TokensTableSkeleton order={order} onSort={onOrder} onMine={onMine} />
        )}
        <CoinGeckoLink />
      </div>
    </Frame>
  );
}
