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
  saveLocalDraft,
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
  function act(row: SavedPage, publish: boolean) {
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
      void checkAccess(client, wallet, row.mint)
        .then((result) => {
          if (current.current === wallet) open(page, result);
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
                <SavedMark mint={page.mint} title={page.title} />
                <div>
                  <strong>{page.title}</strong>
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
      <div className="page-options">
        <Button variant="quiet" size="text" href="/token-pack/preview">
          New page
        </Button>
      </div>
    </section>
  );
}

function SavedMark({ mint, title }: { mint: string; title: string }) {
  const { data } = useQuery(appearanceRead(mint));
  return <TokenMark token={{ name: title, ...data }} />;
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
      ? "Check the name, intro and links."
      : fixture
        ? "Publishing is off in this preview."
        : approved && !canPublish
          ? "Choose an available Pack to publish."
          : undefined;
  const local = saved?.id.startsWith("local-");
  function save(action: string) {
    if (!wallet) return;
    if (!approved) {
      try {
        onSaved(saveLocalDraft(wallet.address, draft));
        setMessage("Draft saved on this device.");
      } catch {
        setMessage("Couldn’t save on this device. Check browser storage.");
      }
      return;
    }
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
        disabled={!!reason}
        onClick={() => save(approved ? "publish" : "save")}
      >
        {approved ? (saved?.live ? "Publish changes" : "Publish") : "Save draft"}
      </Button>
      {approved ? (
        <small>{reason ?? "Sign each change with the approved project wallet."}</small>
      ) : (
        <small>
          Drafts stay on this device. Publish with a wallet named in DNS and your project repository, Kasor
          approval and a signature per change.
        </small>
      )}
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
