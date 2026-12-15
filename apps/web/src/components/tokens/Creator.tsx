"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";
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
  useCreatorLists,
} from "@/lib/data/community";
import { packListRead } from "@/lib/data/packs";
import { formatCents } from "@/lib/money";
import { accentFor } from "@/lib/packs";
import { CREATOR_PAGES } from "@/lib/routes";
import { tokenSeal } from "@/lib/tokenMedallion";
import type { Draft, Owned } from "@/lib/tokenPack/community";
import { mintPath } from "@/lib/tokenPack/mintPath";
import { Button } from "../Button";
import { CopyButton } from "../developers/CopyButton";
import { PackArt } from "../PackArt";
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
  children?: ReactNode;
  fixture?: boolean;
  open: (page: Owned, access: Access) => void;
}) {
  const { busy, run, wallet, message, setMessage, current } = useCreator();
  const client = useQueryClient();
  const [checking, setChecking] = useState(false);
  const list = useCreatorLists(wallet, fixture);
  const loading = !list.held && !list.failed;
  const origin = fixture || typeof window === "undefined" ? "https://kasor.app" : window.location.origin;
  const host = new URL(origin).host;
  const local = list.held && wallet ? localDrafts(wallet.address) : [];
  const pages: SavedPage[] = [
    ...list.pages,
    ...local.map((p) => ({ owned: p, id: p.id, mint: p.draft.mint, title: p.draft.title, live: false })),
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
      <div className="tokens-title">
        <h1 className="screen-title">Your tokens</h1>
        {(!list.held || pages.length > 0) && (
          <Button className="page-options" size="small" href="/token-pack/preview">
            <span aria-hidden="true">+</span> Set up a token
          </Button>
        )}
      </div>
      {list.paid > 0n && <p className="paid-so-far">Kasor has paid you {formatCents(list.paid)} so far.</p>}
      {list.publicError && <p role="status">Couldn't load published tokens.</p>}
      {list.failed && (
        <p className="draft-signin">
          Sign in your wallet to see drafts.{" "}
          <Button variant="quiet" size="text" onClick={() => void list.retry()}>
            Try again
          </Button>
        </p>
      )}
      {(pages.length > 0 || loading) && (
        <ul>
          {pages.map((page) => (
            <TokenCard
              key={page.id}
              page={page}
              host={host}
              origin={origin}
              fixture={fixture}
              busy={busy || checking}
              act={act}
            />
          ))}
          {loading && (
            <li className="token-card draft-skeleton">
              <span className="visually-hidden">Loading drafts…</span>
            </li>
          )}
        </ul>
      )}
      {list.held && !pages.length && (
        <div className="tokens-empty">
          <div className="tokens-empty-stage" aria-hidden="true" />
          <h2>You haven't set up a token yet</h2>
          <Button variant="primary" size="compact" href="/token-pack/preview" className="tokens-empty-action">
            Set up a token
          </Button>
        </div>
      )}
      {message && <p role="status">{message}</p>}
      {retry && (
        <Button size="small" onClick={() => act(retry, false, true)}>
          Retry
        </Button>
      )}
    </section>
  );
}

function TokenCard({
  page,
  origin,
  host,
  fixture,
  busy,
  act,
}: {
  page: SavedPage;
  origin: string;
  host: string;
  fixture: boolean;
  busy: boolean;
  act: (row: SavedPage, publish: boolean) => void;
}) {
  const { mint, owned, live, stats } = page;
  const href = mintPath(mint);
  const { data } = useQuery(appearanceRead(mint));
  const label = data?.name || data?.symbol || shortAddress(mint);
  const draft = page.published?.draft ?? owned?.draft;
  const { data: packs } = useQuery({ ...packListRead(), enabled: !!draft && !fixture });
  const pack = packs?.find((p) => draft?.packs.includes(p.code));
  const seal = tokenSeal(data?.image, data?.symbol, draft);
  return (
    <li className="token-card" data-live={live}>
      <div className="token-card-info">
        <div className="token-card-head">
          <TokenMark token={{ ...data, name: label }} />
          <h2>{label}</h2>
          <p>{live ? "✓ Published" : "○ Draft"}</p>
          {live && (
            <a href={fixture ? origin + href : href}>
              {host}/?token={mint.length > 8 ? shortAddress(mint) : mint}
            </a>
          )}
        </div>
        {live ? (
          <dl className="page-stats">
            {[
              ["Visits", stats?.visits ?? 0],
              ["Buyers", stats?.buyers ?? 0],
              ["Packs sold", stats?.packs ?? 0],
              ["Volume", formatCents(BigInt(stats?.volume ?? 0))],
              ["Earned", formatCents(BigInt(stats?.earned ?? 0))],
            ].map(([title, value]) => (
              <div key={title}>
                <dt>{title}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="draft-note">Not published yet</p>
        )}
      </div>
      <div
        className="token-pouch"
        aria-hidden="true"
        style={{ color: pack ? accentFor(pack.price) : undefined }}
      >
        {pack && <PackArt pack={pack} accent={accentFor(pack.price)} {...seal} />}
      </div>
      <div className="page-actions">
        {live && <CopyButton text={origin + href} label="Copy link" />}
        <Button size="compact" disabled={busy || !owned} onClick={() => act(page, false)}>
          Edit
        </Button>
        {!live && (
          <Button variant="primary" size="compact" disabled={busy} onClick={() => act(page, true)}>
            Publish
          </Button>
        )}
      </div>
    </li>
  );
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

export function Creator({
  children,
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
  children?: ReactNode;
  fixture?: boolean;
}) {
  const { busy, run, wallet, message, setMessage } = useCreator();
  const router = useRouter();
  const reason = busy
    ? "Waiting for your wallet…"
    : !canPublish
      ? "Choose a Pack to publish."
      : invalid
        ? "Check the links."
        : undefined;
  const local = saved?.id.startsWith("local-");
  function save(action: string) {
    if (!wallet) return;
    if (!approved) return;
    void run<Owned>(
      { action, id: local ? undefined : saved?.id, revision: local ? undefined : saved?.revision, draft },
      (page) => {
        if (local && saved) clearPublishedDraft(wallet.address, saved);
        if (action === "publish") {
          router.replace(CREATOR_PAGES);
          return;
        }
        onSaved(page);
        setMessage("Unpublished");
      },
    );
  }
  return (
    <>
      <div id="studio-inputs">
        {children}
        {saved?.live && (
          <>
            <Share mint={draft.mint} />
            <Button size="small" disabled={busy || !approved} onClick={() => save("unpublish")}>
              Unpublish · reset to automatic
            </Button>
          </>
        )}
      </div>
      <div className="creator-tools">
        <Button
          variant="primary"
          pending={busy}
          disabled={!approved || !canPublish}
          onClick={() => {
            if (invalid) {
              document.querySelector("#studio-inputs [role=alert]")?.scrollIntoView({ block: "nearest" });
              return;
            }
            if (fixture) router.replace("/dev/screens/your-pages-one");
            else save("publish");
          }}
        >
          {saved?.live ? "Publish changes" : "Publish"}
        </Button>
        {reason && <small>{reason}</small>}
        {message && <p role="status">{message}</p>}
      </div>
    </>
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
