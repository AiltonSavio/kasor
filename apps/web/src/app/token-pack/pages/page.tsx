"use client";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { SiteHeader } from "@/components/SiteHeader";
import { MyPages } from "@/components/tokens/Creator";
import { useWallet } from "@/components/WalletContext";
import {
  type Access,
  checkedDesign,
  localDrafts,
  type PageList,
  publishedListKey,
  usePageList,
} from "@/lib/data/community";
import { CREATOR_PAGES, HOME } from "@/lib/routes";
import type { Owned } from "@/lib/tokenPack/community";
import { Draft } from "../preview/Editor";
import "./pages.css";
/** Your communities lists pages for the connected wallet. Without one, the screen sends you home. */
export default function Pages() {
  const { wallet, restoring } = useWallet();
  const router = useRouter();
  useEffect(() => {
    if (!wallet && !restoring) router.replace(HOME);
  }, [wallet, restoring, router]);
  return wallet ? (
    <Suspense>
      <Dashboard key={wallet.address} />
    </Suspense>
  ) : null;
}
function Dashboard() {
  const { wallet } = useWallet();
  const params = useSearchParams();
  const [edit, setEdit] = useState<{ page: Owned; access: Access }>();
  const pages = usePageList(wallet?.address);
  const client = useQueryClient();
  const saved =
    edit && wallet
      ? (localDrafts(wallet.address).find((p) => p.id === edit.page.id) ??
        pages?.find((p) => p.id === edit.page.id && p.owned && p.owned.revision > edit.page.revision)
          ?.owned ??
        edit.page)
      : undefined;
  // A second device can publish while the signed list is still held. The access
  // read carries the live design but its revision can include a private save.
  const checked = saved?.live && wallet ? checkedDesign(client, wallet, saved.draft.mint) : undefined;
  const published =
    saved?.live && wallet
      ? client
          .getQueryData<PageList>(publishedListKey(wallet.address))
          ?.pages.find((row) => row.id === saved.id)?.published
      : undefined;
  const latest =
    saved &&
    checked &&
    checked.id === saved.id &&
    checked.revision > saved.revision &&
    checked.revision === published?.revision
      ? checked
      : saved;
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
