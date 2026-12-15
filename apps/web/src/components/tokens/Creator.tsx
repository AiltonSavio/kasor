"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { shortAddress } from "@/lib/accountMenu";
import { appearanceRead } from "@/lib/data/appearance";
import {
  type Access,
  checkAccess,
  clearPublishedDraft,
  creatorRequest,
  localDrafts,
  type SavedPage,
  type signedAction,
  usePageList,
} from "@/lib/data/community";

import { formatCents } from "@/lib/money";
import type { Draft, Owned, Totals } from "@/lib/tokenPack/community";
import { mintPath } from "@/lib/tokenPack/mintPath";
import { Button } from "../Button";
import { CopyButton } from "../developers/CopyButton";
import { useWallet } from "../WalletContext";
import { TokenMark } from "./CreatorEntryView";

export function useCreator() {
  const { wallet, openConnect } = useWallet();
  const client = useQueryClient();
  const current = useRef(wallet);
  useEffect(() => {
    current.current = wallet;
    return () => {
      current.current = undefined;
    };
  }, [wallet]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function run<T>(
    input: Parameters<typeof signedAction>[1],
    done?: (response: T) => void | Promise<void>,
  ) {
    if (!wallet) return openConnect();
    setBusy(true);
    setMessage("");
    try {
      const result = await creatorRequest<T>(client, wallet, input);
      if (current.current === wallet) await done?.(result);
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return { busy, run, wallet, message, setMessage, current };
}

export function MyPages({
  open,
  fixture = false,
}: {
  fixture?: boolean;
  open: (page: Owned, access: Access) => void;
}) {
  const { busy, run, wallet, message, setMessage, current } = useCreator();
  const client = useQueryClient();
  const [checking, setChecking] = useState(false);
  const [arrival] = useState(Date.now);
  const remote = usePageList(wallet?.address, arrival);
  const origin = fixture || typeof window === "undefined" ? "https://kasor.app" : window.location.origin;
  const host = new URL(origin).host;
  const local = wallet ? localDrafts(wallet.address) : [];
  const pages: SavedPage[] = [
    ...(remote ?? []),
    ...local.map((p) => ({ id: p.id, mint: p.draft.mint, title: p.draft.title, live: false })),
  ];
  const [retry, setRetry] = useState<SavedPage>();
  function act(row: SavedPage, publish: boolean, again = false) {
    if (!wallet) return;
    const cached = local.find((p) => p.id === row.id);

    const page = cached ?? row.owned;
    if (!page) {
      setMessage("This design is unavailable.");
      return;
    }
    if (publish) {
      void run(
        {
          action: "publish",
          id: cached ? undefined : page.id,
          revision: cached ? undefined : page.revision,
          draft: page.draft,
        },
        () => {
          if (cached) clearPublishedDraft(wallet.address, cached);
          setMessage("Published");
        },
      );
    } else {
      setChecking(true);
      setRetry(undefined);
      setMessage("");
      void checkAccess(client, wallet, row.mint, again)
        .then((result) => {
          if (current.current !== wallet) return;
          if (result === "approved") open(page, result);
          else if (result === "failed") {
            setMessage("Couldn't check access");
            setRetry(row);
          } else setMessage("This wallet doesn't own this token.");
        })
        .finally(() => setChecking(false));
    }
  }
  return (
    <section className="my-pages">
      <h1>Your pages</h1>
      {!remote && (
        <div className="page-load">
          <Button
            variant="primary"
            size="compact"
            pending={busy}
            disabled={checking}
            onClick={() => run({ action: "list", includeDrafts: true })}
          >
            Load my pages
          </Button>
        </div>
      )}
      {pages.length > 0 && (
        <ul>
          {pages.map((page) => {
            const href = mintPath(page.mint);
            return (
              <li key={page.id}>
                <SavedMark mint={page.mint} />
                <div>
                  <SavedMark mint={page.mint} name />
                  {page.live ? (
                    <p>
                      <span>✓ Published</span> ·{" "}
                      <a href={fixture ? origin + href : href}>
                        {host}/?token={page.mint.length > 8 ? shortAddress(page.mint) : page.mint}
                      </a>
                    </p>
                  ) : (
                    <p>○ Draft</p>
                  )}
                  <p className="page-stats">
                    {page.stats?.visits ?? 0} visits · {page.stats?.buyers ?? 0} buyers ·{" "}
                    {page.stats?.packs ?? 0} Packs · {formatCents(BigInt(page.stats?.volume ?? 0))} volume
                  </p>
                </div>
                <div className="page-actions">
                  {page.live && <CopyButton text={origin + href} label="Copy link" />}
                  <Button size="compact" disabled={busy || checking} onClick={() => act(page, false)}>
                    Edit
                  </Button>
                  {!page.live && (
                    <Button
                      variant="primary"
                      size="compact"
                      disabled={busy || checking}
                      onClick={() => act(page, true)}
                    >
                      Publish
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {remote && !pages.length && <p>No pages in this wallet yet.</p>}
      {message && <p role="status">{message}</p>}
      {retry && (
        <Button size="small" onClick={() => act(retry, false, true)}>
          Retry
        </Button>
      )}
      <div className="page-options">
        <Button variant="quiet" size="text" href="/token-pack/preview">
          New page
        </Button>
      </div>
    </section>
  );
}

function SavedMark({ mint, name }: { mint: string; name?: boolean }) {
  const { data } = useQuery(appearanceRead(mint));
  const label = data?.name || data?.symbol || shortAddress(mint);
  return name ? <strong>{label}</strong> : <TokenMark token={{ ...data, name: label }} />;
}

function Share({ mint }: { mint: string }) {
  const href = window.location.origin + mintPath(mint);
  const button = `<a href="${href}&amp;source=button" target="_self" onclick="if(matchMedia('(pointer:fine)').matches){const w=window.open('about:blank','_blank','popup,width=540,height=840');if(w){w.opener=null;w.location.replace(this.href);return false}}">Open a Pack on Kasor</a>`;
  return (
    <div className="creator-tools">
      <a href={href} target="_blank" rel="noreferrer">
        {href}
      </a>
      <CopyButton text={href} label="Copy link" />
      <CopyButton text={button} label="Copy button" />
    </div>
  );
}

function Report({ id }: { id: string }) {
  const { busy, run, message } = useCreator();
  const today = new Date().toISOString().slice(0, 10);
  const [from, setFrom] = useState(today),
    [to, setTo] = useState(today);
  const [result, setResult] = useState<{ network: string; from: string; to: string; rows: Totals[] }>();
  return (
    <details>
      <summary>Private results</summary>
      <label>
        From
        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
      </label>
      <label>
        Through
        <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
      </label>
      <Button
        size="small"
        disabled={busy}
        onClick={() => run<NonNullable<typeof result>>({ action: "report", id, from, to }, setResult)}
      >
        View results
      </Button>
      {message && <p role="alert">{message}</p>}
      {result && (
        <>
          <p>
            {result.network} · {result.from} – {result.to} · UTC reservation dates. Visits are estimates.
            These figures show observed activity only.
          </p>
          {result.rows.map((r) => (
            <section key={r.source}>
              <strong>{{ all: "All sources", page: "Link", button: "Button" }[r.source]}</strong>
              <p>
                {r.visits} visits · {r.buyers} buying wallets · {r.packs} delivered · {r.keeps} kept
              </p>
              <p>
                {formatCents(BigInt(r.volume))} Pack volume · {formatCents(BigInt(r.sales))} sales
              </p>
              <p>
                {r.converted} swaps · {formatCents(BigInt(r.spent))} converted · {units(r.units, r.decimals)}{" "}
                tokens received
              </p>
            </section>
          ))}
        </>
      )}
    </details>
  );
}
function units(value: string, decimals: number) {
  if (!decimals) return value;
  const digits = value.padStart(decimals + 1, "0");
  return `${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`;
}

export function Creator({
  saved,
  onSaved,
  draft,
  approved,
  invalid,
  canPublish,
  fixture,
}: {
  saved?: Owned;
  onSaved: (page: Owned) => void;
  draft: Draft;
  approved: boolean;
  invalid: boolean;
  canPublish: boolean;
  fixture?: boolean;
}) {
  const { busy, run, wallet, message, setMessage } = useCreator();
  const reason = busy
    ? "Waiting for your wallet…"
    : invalid
      ? "Check the links."
      : fixture
        ? "Publishing is off in this preview."
        : !canPublish
          ? "Choose an available Pack to publish."
          : undefined;
  const local = saved?.id.startsWith("local-");
  function save(action: string) {
    if (!wallet) return;
    if (!approved) return;
    void run<Owned>(
      { action, id: local ? undefined : saved?.id, revision: local ? undefined : saved?.revision, draft },
      (page) => {
        if (local && saved) clearPublishedDraft(wallet.address, saved);
        onSaved(page);
        setMessage(action === "publish" ? "Published" : "Page unpublished");
      },
    );
  }
  return (
    <div className="creator-tools">
      <Button
        variant="primary"
        pending={busy}
        disabled={!approved || !!reason}
        onClick={() => save("publish")}
      >
        {saved?.live ? "Publish changes" : "Publish"}
      </Button>
      <small>{reason ?? "Sign each change with your wallet."}</small>
      {message && <p role="status">{message}</p>}
      {saved?.live && (
        <>
          <Share mint={draft.mint} />
          <Button size="small" disabled={busy || !approved} onClick={() => save("unpublish")}>
            Unpublish · reset to automatic
          </Button>
        </>
      )}
      {saved && !local && wallet && <Report key={wallet.address} id={saved.id} />}
    </div>
  );
}
export function CreatorConnect() {
  const { openConnect, closeConnect, restoring } = useWallet();
  useEffect(() => {
    if (restoring) return;
    openConnect();
    return closeConnect;
  }, [restoring, openConnect, closeConnect]);
  return (
    <main className="creator-connect">
      <Button variant="primary" disabled={restoring} aria-haspopup="dialog" onClick={openConnect}>
        Connect wallet
      </Button>
    </main>
  );
}
