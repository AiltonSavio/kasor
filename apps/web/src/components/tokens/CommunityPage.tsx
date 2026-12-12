"use client";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ink } from "@/app/token-pack/preview/theme";
import { countVisit } from "@/lib/data/community";
import { useTokenPacks } from "@/lib/data/tokenPacks";
import { formatPrice } from "@/lib/packs";
import type { Published } from "@/lib/tokenPack/community";
import { CopyButton } from "../developers/CopyButton";
import { TokenCheckout } from "./TokenCheckout";
import "./community.css";

export function CommunityPage({ page }: { page: Published }) {
  const { draft } = page;
  const source = useSearchParams().get("source") === "button" ? "button" : "page";
  const seen = useRef(false);
  useEffect(() => {
    if (seen.current) return;
    seen.current = true;
    void countVisit(page.id, source).catch(() => undefined);
  }, [page.id, source]);
  const { data, error } = useTokenPacks(draft.mint);
  const rows = data?.packs.filter((p) => draft.packs.includes(p.code)) ?? [];
  const available = rows.filter((p) => p.eligibility.state !== "unavailable");
  const [chosen, setChosen] = useState("");
  const selected = chosen ? rows.find((p) => p.code === chosen) : available[0];
  return (
    <div
      className="community"
      style={{ backgroundImage: draft.background ? `url(${draft.background})` : undefined }}
    >
      <header
        className="community-head"
        style={{ backgroundColor: draft.ground, color: ink(draft.ground), borderColor: draft.color }}
      >
        <strong>Kasor · Unofficial community Pack</strong>
        <h1>{draft.title}</h1>
        {draft.intro && <p>{draft.intro}</p>}
        {draft.social
          .split(/\s+/)
          .filter(Boolean)
          .map((url) => (
            <a key={url} href={url} target="_blank" rel="noreferrer nofollow ugc">
              {new URL(url).hostname}
            </a>
          ))}
        <div>Solana · {data?.token.symbol} · Your wallet</div>
        <code>{draft.mint}</code> <CopyButton text={draft.mint} label="Copy mint" />
        {rows.length > 0 && (
          <label>
            Collector Crypt · Choose a Pack
            <select value={selected?.code ?? ""} onChange={(e) => setChosen(e.target.value)}>
              {rows.map((p) => (
                <option key={p.code} value={p.code} disabled={p.eligibility.state === "unavailable"}>
                  {p.name} · {formatPrice(p.price)} · {p.eligibility.state}
                </option>
              ))}
            </select>
          </label>
        )}
        {selected && <p>{selected.eligibility.reason}</p>}
        {draft.prefer && <p>Suggested payment · {draft.prefer}. You can always choose USDC.</p>}
        {error ? (
          <p>{error.message}</p>
        ) : !data ? (
          <p>Checking the Packs…</p>
        ) : !available.length ? (
          <p>No selected Pack is available right now. {rows[0]?.eligibility.reason} Try again later.</p>
        ) : null}
      </header>
      {selected && selected.eligibility.state !== "unavailable" && (
        <TokenCheckout
          key={selected.code}
          mint={draft.mint}
          code={selected.code}
          community={{ page, source }}
        />
      )}
    </div>
  );
}
