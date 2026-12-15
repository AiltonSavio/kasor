"use client";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { SiteHeader } from "@/components/SiteHeader";
import { CreatorConnect, MyPages } from "@/components/tokens/Creator";
import { useWallet } from "@/components/WalletContext";
import { type Access, localDrafts, usePageList } from "@/lib/data/community";
import { CREATOR_PAGES } from "@/lib/routes";
import type { Owned } from "@/lib/tokenPack/community";
import { Draft } from "../preview/Editor";
import "./pages.css";
export default function Pages() {
  const { wallet } = useWallet();
  return wallet ? (
    <Suspense>
      <Dashboard key={wallet.address} />
    </Suspense>
  ) : (
    <CreatorConnect />
  );
}
function Dashboard() {
  const { wallet } = useWallet();
  const params = useSearchParams();
  const [edit, setEdit] = useState<{ page: Owned; access: Access }>();
  const pages = usePageList(wallet?.address);
  const latest =
    edit && wallet
      ? (localDrafts(wallet.address).find((p) => p.id === edit.page.id) ??
        pages?.find((p) => p.id === edit.page.id)?.owned ??
        edit.page)
      : undefined;
  return (
    <main className="page token-studio">
      <SiteHeader />
      {edit?.access === "approved" && latest && params.get("edit") === edit.page.id ? (
        <Draft
          key={latest.id}
          initial={latest}
          onSaved={(page) => {
            setEdit({ ...edit, page });
            if (page.id !== edit.page.id)
              window.history.replaceState(null, "", `${CREATOR_PAGES}?edit=${encodeURIComponent(page.id)}`);
          }}
          mint={edit.page.draft.mint}
          approved={edit.access === "approved"}
        />
      ) : (
        <MyPages
          open={(page, access) => {
            setEdit({ page, access });
            window.history.pushState(null, "", `${CREATOR_PAGES}?edit=${encodeURIComponent(page.id)}`);
          }}
        />
      )}
    </main>
  );
}
