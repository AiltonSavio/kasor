"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { collectClaim, readClaimBalance } from "@/lib/claim";
import { describeError } from "@/lib/flow";
import { browserStore, readSold } from "@/lib/history";
import { formatUsdc } from "@/lib/money";
import { cardPath, HOME } from "@/lib/routes";
import { loadTrade } from "@/lib/trade";
import { useYours } from "@/lib/useYours";
import { Collect } from "./Collect";
import { SiteHeader } from "./SiteHeader";
import { useWallet } from "./WalletContext";

type Row = { card: string; name: string; imageUrl?: string; state: string; value?: bigint };

/** Your Cards, a screen of its own: what the Buyback Prices add up to, then each Card and what became of it. */
export function CardsScreen() {
  const { wallet, openConnect } = useWallet();
  const { yours, error } = useYours(wallet?.address);
  const [claimable, setClaimable] = useState(0n);
  const [busy, setBusy] = useState(false);
  const [collectError, setCollectError] = useState<string>();

  const refreshClaim = useCallback(async () => {
    if (!wallet) return setClaimable(0n);
    try {
      setClaimable(await readClaimBalance(wallet.address));
    } catch {
      setClaimable(0n);
    }
  }, [wallet]);
  useEffect(() => {
    void refreshClaim();
  }, [refreshClaim]);

  const collect = async () => {
    if (!wallet) return;
    setBusy(true);
    setCollectError(undefined);
    try {
      await collectClaim(wallet);
      await refreshClaim();
    } catch (e) {
      setCollectError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  const rows: Row[] = yours
    ? [
        ...yours.loans.map((item): Row => {
          const trade = loadTrade(item.card.address);
          const state =
            item.loan.state === "drawn"
              ? `On loan${trade ? ` · SOL ${trade.side === "long" ? "Long" : "Short"} ${trade.leverage}x` : ""}`
              : "Deposited, nothing owed";
          return {
            card: item.card.address,
            name: item.card.name,
            imageUrl: item.card.imageUrl,
            state,
            value: item.buyback?.available ? item.buyback.price : item.loan.floor,
          };
        }),
        ...yours.held.map(
          (reveal): Row => ({
            card: reveal.card.address,
            name: reveal.card.name,
            imageUrl: reveal.card.imageUrl,
            state: "Kept",
            value: reveal.buyback,
          }),
        ),
      ]
    : [];
  const sold = wallet
    ? readSold(browserStore(), wallet.address).filter((r) => !rows.some((row) => row.card === r.card))
    : [];
  const total = rows.reduce((sum, r) => sum + (r.value ?? 0n), 0n);

  return (
    <div className="page">
      <SiteHeader />
      <main className="cards-screen">
        <h1 className="terms-title">Your Cards</h1>
        <Collect amount={claimable} busy={busy} onCollect={collect} />
        {collectError ? (
          <p className="error" role="alert">
            {collectError}
          </p>
        ) : null}
        {!wallet ? (
          <div className="cards-empty">
            <p>Connect a wallet to see your Cards.</p>
            <button type="button" className="btn secondary" onClick={openConnect}>
              Connect wallet
            </button>
          </div>
        ) : !yours ? (
          <p className="muted" aria-live="polite">
            {error ?? "Reading your Cards"}
          </p>
        ) : rows.length === 0 && sold.length === 0 ? (
          <div className="cards-empty">
            <p>You have no Cards yet.</p>
            <Link className="btn secondary" href={HOME}>
              Rip a pack
            </Link>
          </div>
        ) : (
          <>
            <p className="cards-total">
              <span className="muted">Buyback value</span>
              <strong>{formatUsdc(total)}</strong>
            </p>
            <ul className="card-rows">
              {rows.map((row) => (
                <li key={row.card}>
                  <Link className="card-row" href={cardPath(row.card)}>
                    {row.imageUrl ? (
                      // biome-ignore lint/performance/noImgElement: the Player's own Card from Collector Crypt
                      <img className="card-thumb" src={row.imageUrl} alt="" />
                    ) : (
                      <span className="card-thumb" />
                    )}
                    <span className="card-row-text">
                      <span className="card-row-name">{row.name}</span>
                      <span className="muted">{row.state}</span>
                    </span>
                    <span className="card-row-value">
                      {row.value !== undefined ? formatUsdc(row.value) : ""}
                    </span>
                  </Link>
                </li>
              ))}
              {sold.map((r) => (
                <li key={r.card}>
                  <Link className="card-row" href={cardPath(r.card)}>
                    {r.imageUrl ? (
                      // biome-ignore lint/performance/noImgElement: the Player's own Card from Collector Crypt
                      <img className="card-thumb dim" src={r.imageUrl} alt="" />
                    ) : (
                      <span className="card-thumb" />
                    )}
                    <span className="card-row-text">
                      <span className="card-row-name">{r.name}</span>
                      <span className="muted">Sold</span>
                    </span>
                    <span className="card-row-value">{formatUsdc(BigInt(r.refund))}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </main>
    </div>
  );
}
