"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { shortAddress } from "@/lib/accountMenu";
import { appearanceRead } from "@/lib/data/appearance";
import {
  type Access,
  accessWords,
  checkAccess,
  clearPublishedDraft,
  creatorRequest,
  localDrafts,
  type PageList,
  publishedAccess,
  publishedListRead,
  type SavedPage,
  type signedAction,
  useCreatorLists,
} from "@/lib/data/community";
import { packListRead } from "@/lib/data/packs";
import { logoAccentRead } from "@/lib/data/tokenPacks";
import { formatCents, formatShareDollars } from "@/lib/money";
import { accentFor } from "@/lib/packs";
import { pouchArtUrl } from "@/lib/pouchFace";
import { CREATOR_PAGES } from "@/lib/routes";
import { tokenSeal } from "@/lib/tokenMedallion";
import { cardPack } from "@/lib/tokenPack/cardPack";
import { type Draft, type Owned, pagePacks } from "@/lib/tokenPack/community";
import { mintPath } from "@/lib/tokenPack/mintPath";
import { Button } from "../Button";
import { CopyButton } from "../developers/CopyButton";
import { LitLight } from "../LitLight";
import { PackArt } from "../PackArt";
import { Skeleton, SkLine } from "../Skeletons";
import { ToastOf, useToast } from "../Toasts";
import { useWallet } from "../WalletContext";
import { TokenMark } from "./CreatorEntryView";
import { UnpayableBadge } from "./UnpayableBadge";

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

const TABS = [
  { key: "published", label: "Published" },
  { key: "drafts", label: "Drafts" },
] as const;
type Tab = (typeof TABS)[number]["key"];

/**
 * Published pages are public, so that tab opens without the wallet. Drafts are private: choosing the Drafts tab is what
 * asks the wallet to sign.
 */
export function MyPages({
  open,
  fixture = false,
  startOn,
}: {
  children?: ReactNode;
  fixture?: boolean;
  startOn?: Tab;
  open: (page: Owned, access: Access) => void;
}) {
  const { busy, run, wallet, message, setMessage, current } = useCreator();
  const toast = useToast();
  const client = useQueryClient();
  const [checking, setChecking] = useState(false);
  const list = useCreatorLists(wallet, fixture);
  const origin = fixture || typeof window === "undefined" ? "https://kasor.app" : window.location.origin;
  const host = new URL(origin).host;
  const local = wallet ? localDrafts(wallet.address) : [];
  const published = list.pages.filter((p) => p.live);
  const drafts: SavedPage[] = [
    ...list.pages.filter((p) => !p.live),
    ...local.map((p) => ({ owned: p, id: p.id, mint: p.draft.mint, title: p.draft.title, live: false })),
  ];
  const [picked, setPicked] = useState(startOn);
  const tab: Tab = picked ?? (list.held && !published.length && drafts.length ? "drafts" : "published");
  const pages = tab === "drafts" ? drafts : published;
  function choose(next: Tab, focus = false) {
    setPicked(next);
    if (focus) document.getElementById(`pages-tab-${next}`)?.focus();
    if (next === "drafts" && !list.held && !list.asking) void list.showDrafts();
  }
  const [retry, setRetry] = useState<SavedPage>();
  const empty = tab === "published" ? list.read && !published.length : list.held && !drafts.length;
  const loading = tab === "drafts" ? list.asking : !list.read && !list.publicError;
  async function edit(row: SavedPage, again: boolean) {
    if (!wallet) return;
    setChecking(true);
    setRetry(undefined);
    setMessage("");
    try {
      const held = local.find((p) => p.id === row.id) ?? row.owned;
      if (row.live) {
        const { access, design } = await publishedAccess(wallet, row.mint);
        if (current.current !== wallet) return;
        if (access !== "approved") {
          setMessage(accessWords(access));
          return;
        }
        // Access reports the stored revision, even when the design is still
        // the last publication. Only a signed read can supply a private edit.
        if (held && design?.id === row.id && held.revision === design.revision) {
          open(held, access);
          return;
        }
        let published = row.published;
        if (!design || design.id !== row.id || design.revision !== published?.revision) {
          const fresh = await list.readAgain();
          if (current.current !== wallet) return;
          if (fresh.isError) throw fresh.error;
          published = fresh.data?.pages.find((p) => p.id === row.id)?.published;
        }
        if (design?.id === row.id && design.revision === published?.revision) {
          open(design, access);
          return;
        }
        const signed = await list.showDrafts();
        if (current.current !== wallet) return;
        const owned = signed.data?.pages.find((p) => p.id === row.id)?.owned;
        if (signed.isError || !owned) throw Error("Could not read this design.");
        open(owned, access);
        return;
      }
      const page =
        held ??
        (await creatorRequest<PageList>(client, wallet, { action: "list", includeDrafts: true })).pages.find(
          (p) => p.id === row.id,
        )?.owned;
      if (current.current !== wallet) return;
      if (!page) {
        setMessage("This design is unavailable.");
        return;
      }
      const result = await checkAccess(client, wallet, row.mint, again);
      if (current.current !== wallet) return;
      if (result === "approved") open(page, result);
      else if (result === "failed") {
        setMessage("Couldn't check access");
        setRetry(row);
      } else setMessage(accessWords(result));
    } catch {
      if (current.current === wallet) setMessage("Couldn't open this for editing. Tap Edit to try again.");
    } finally {
      setChecking(false);
    }
  }
  function act(row: SavedPage, publish: boolean, again = false) {
    if (!wallet) return;
    const cached = local.find((p) => p.id === row.id);
    if (publish) {
      const page = cached ?? row.owned;
      if (!page) {
        setMessage("This design is unavailable.");
        return;
      }
      void run(
        {
          action: "publish",
          id: cached ? undefined : page.id,
          revision: cached ? undefined : page.revision,
          draft: page.draft,
        },
        () => {
          if (cached) clearPublishedDraft(wallet.address, cached);
          toast({ kind: "plain", text: "Published" });
        },
      );
    } else void edit(row, again);
  }
  return (
    <section className="my-pages">
      <div className="tokens-title">
        <h1 className="screen-title">Your communities</h1>
        {!empty && (
          <Button className="page-options" size="small" href="/token-pack/preview">
            <span aria-hidden="true">+</span> Set up a token community
          </Button>
        )}
      </div>
      {(list.owed > 0n || list.paid > 0n) && (
        <p className="paid-so-far">
          {[
            list.owed > 0n && `Kasor owes you ${formatShareDollars(list.owed)}.`,
            list.paid > 0n &&
              `${list.owed > 0n ? "It" : "Kasor"} has paid you ${formatShareDollars(list.paid)} so far.`,
          ]
            .filter(Boolean)
            .join(" ")}
        </p>
      )}
      <div className="tabs" role="tablist" aria-label="Your communities">
        {TABS.map((t) => (
          <button
            key={t.key}
            id={`pages-tab-${t.key}`}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            aria-controls="pages-panel"
            tabIndex={tab === t.key ? 0 : -1}
            className={tab === t.key ? "tab on" : "tab"}
            onClick={() => choose(t.key)}
            onKeyDown={(e) => {
              if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
              e.preventDefault();
              choose(tab === "drafts" ? "published" : "drafts", true);
            }}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div id="pages-panel" role="tabpanel" aria-labelledby={`pages-tab-${tab}`}>
        {tab === "published" && list.publicError && (
          <p role="status">
            Couldn't load published tokens.{" "}
            <Button variant="quiet" size="text" onClick={() => void list.readAgain()}>
              Try again
            </Button>
          </p>
        )}
        {tab === "drafts" && list.failed && (
          <p className="draft-signin" role="status">
            Couldn't show your drafts.{" "}
            <Button variant="quiet" size="text" onClick={() => void list.showDrafts()}>
              Try again
            </Button>
          </p>
        )}
        {tab === "drafts" && list.asking && (
          <p className="draft-signin" role="status">
            Approve the request in your wallet to see your drafts.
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
              <TokenCardSkeleton
                live={tab === "published"}
                label={tab === "drafts" ? "Loading drafts…" : "Loading your communities…"}
              />
            )}
          </ul>
        )}
        {empty && (
          <div className="tokens-empty">
            <div className="tokens-empty-stage" aria-hidden="true" />
            <h2>
              {tab === "drafts"
                ? "You have no drafts"
                : `You haven't ${list.held && !drafts.length ? "set up" : "published"} a token community yet`}
            </h2>
            <Button
              variant="primary"
              size="compact"
              href="/token-pack/preview"
              className="tokens-empty-action"
            >
              Set up a token community
            </Button>
          </div>
        )}
      </div>
      <ToastOf words={message} />
      {retry && (
        <Button size="small" onClick={() => act(retry, false, true)}>
          Retry
        </Button>
      )}
    </section>
  );
}

/** A community card while its list is read: the card's own head, stats and actions, drawn as shimmering blocks. */
function TokenCardSkeleton({ live, label }: { live: boolean; label: string }) {
  return (
    <li className="lit token-card sk-card" data-live={live} aria-busy="true">
      <LitLight />
      <span className="visually-hidden" role="status">
        {label}
      </span>
      <div className="token-card-info" aria-hidden="true">
        <div className="token-card-head">
          <Skeleton className="sk-mark" />
          <SkLine width="9em" className="sk-title" />
          <SkLine width="5em" />
        </div>
        {live ? (
          <dl className="page-stats">
            {["a", "b", "c", "d", "e"].map((id) => (
              <div key={id}>
                <dt>
                  <SkLine width="4.5em" />
                </dt>
                <dd>
                  <SkLine width="3.2em" />
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="draft-note">
            <SkLine width="8em" />
          </p>
        )}
      </div>
      <div className="token-pouch" aria-hidden="true">
        <Skeleton className="sk-pouch" />
      </div>
      <div className="page-actions" aria-hidden="true">
        <Skeleton className="sk-action" />
        {!live && <Skeleton className="sk-action" />}
      </div>
    </li>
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
  const { mint, owned, live, stats, unpayable } = page;
  const href = mintPath(mint);
  const { data, isPending: naming } = useQuery(appearanceRead(mint));
  const { data: logo } = useQuery({ ...logoAccentRead(data?.image), enabled: !naming });
  const label = tokenLabel(mint, data);
  const draft = page.published?.draft ?? owned?.draft;
  const { data: packs, isError: noPacks } = useQuery({ ...packListRead(), enabled: !!draft && !fixture });
  // Waits for the logo's colour (2.5 seconds at most), so the card never swaps one Pack for another.
  const pack = packs && draft && logo && cardPack(pagePacks(packs, draft), logo);
  const seal = tokenSeal(data, draft);
  return (
    <li className="lit token-card" data-live={live} data-unpayable={(live && !!unpayable) || undefined}>
      <LitLight art={pack && pouchArtUrl(pack.price, pack.category.label)} />
      <div className="token-card-info">
        <div className="token-card-head">
          <TokenMark token={{ ...data, name: label }} />
          <h2>{label}</h2>
          <p>{live ? "✓ Published" : data?.fromMetadata ? `○ Draft · ${shortAddress(mint)}` : "○ Draft"}</p>
          {live && (
            <a href={fixture ? origin + href : href}>
              {host}
              {mint.length > 8 ? href.replace(mint, shortAddress(mint)) : href}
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
              ["Earned", formatShareDollars(BigInt(stats?.earned ?? 0))],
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
      <div className="token-pouch" aria-hidden="true">
        {pack ? (
          <PackArt pack={pack} accent={accentFor(pack.price)} {...seal} />
        ) : (
          draft && !noPacks && !(packs && logo) && <Skeleton className="sk-pouch" />
        )}
      </div>
      {live && unpayable && <UnpayableBadge token={label} unpayable={unpayable} />}
      <div className="page-actions">
        {live && <CopyButton text={origin + href} label="Copy link" />}
        <Button size="compact" disabled={busy || (!owned && !live)} onClick={() => act(page, false)}>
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

/** How a token is named on the owner's screens: its name, else its symbol, else its shortened mint. */
const tokenLabel = (mint: string, token?: { name?: string; symbol?: string }) =>
  token?.name || token?.symbol || shortAddress(mint);

function Share({ mint }: { mint: string }) {
  const href = window.location.origin + mintPath(mint);
  const launcher = window.location.origin + mintPath(mint, undefined, { source: "button" });
  const button = `<a href="${launcher}" target="_self" onclick="if(matchMedia('(pointer:fine)').matches){const w=window.open('about:blank','_blank','popup,width=540,height=840');if(w){w.opener=null;w.location.replace(this.href);return false}}">Open a Pack on Kasor</a>`;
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
  leave,
  onInvalid,
}: {
  saved?: Owned;
  onSaved: (page: Owned) => void;
  draft: Draft;
  approved: boolean;
  invalid: boolean;
  canPublish: boolean;
  children?: ReactNode;
  fixture?: boolean;
  leave?: (href: string) => void;
  onInvalid?: () => void;
}) {
  const { busy, run, wallet, message } = useCreator();
  const toast = useToast();
  const router = useRouter();
  const go = leave ?? ((href: string) => router.replace(href));
  const reason = busy
    ? "Waiting for your wallet…"
    : !canPublish
      ? "Choose a Pack to publish."
      : invalid
        ? "Check the links."
        : undefined;
  const local = saved?.id.startsWith("local-");
  const { data: listed } = useQuery({
    ...publishedListRead(wallet?.address ?? ""),
    enabled: !!wallet && !!saved?.live && !fixture,
  });
  const unpayable = saved?.live ? listed?.pages.find((p) => p.id === saved.id)?.unpayable : undefined;
  const { data: token } = useQuery({ ...appearanceRead(draft.mint), enabled: !!unpayable });
  function save(action: string) {
    if (!wallet) return;
    if (!approved) return;
    void run<Owned>(
      { action, id: local ? undefined : saved?.id, revision: local ? undefined : saved?.revision, draft },
      (page) => {
        if (local && saved) clearPublishedDraft(wallet.address, saved);
        if (action === "publish") {
          go(CREATOR_PAGES);
          return;
        }
        onSaved(page);
        toast({ kind: "plain", text: "Unpublished" });
      },
    );
  }
  return (
    <>
      <div id="studio-inputs">
        {children}
        {saved?.live && (
          <>
            {unpayable && <UnpayableBadge token={tokenLabel(draft.mint, token)} unpayable={unpayable} />}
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
              onInvalid?.();
              document.querySelector("#studio-inputs [role=alert]")?.scrollIntoView({ block: "nearest" });
              return;
            }
            if (fixture) go("/dev/screens/your-pages-one");
            else save("publish");
          }}
        >
          {saved?.live ? "Publish changes" : "Publish"}
        </Button>
        {reason && <small>{reason}</small>}
        <ToastOf words={message} />
      </div>
    </>
  );
}
