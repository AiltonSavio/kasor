"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { appearanceRead } from "@/lib/data/appearance";
import { creatorRequest, type signedAction, usePageList } from "@/lib/data/community";
import { useTokenPacks } from "@/lib/data/tokenPacks";
import { formatCents } from "@/lib/money";
import { actionsOff, type Draft, type Owned, suggestedPayment, type Totals } from "@/lib/tokenPack/community";
import { mintPath } from "@/lib/tokenPack/mintPath";
import { Button } from "../Button";
import { CopyButton } from "../developers/CopyButton";
import { useWallet } from "../WalletContext";
import { TokenMark } from "./CreatorEntryView";

function useCreator() {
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
  async function run<T>(input: Parameters<typeof signedAction>[1], done?: (response: T) => void) {
    if (!wallet) return openConnect();
    setBusy(true);
    setMessage("");
    try {
      const result = await creatorRequest<T>(client, wallet, input);
      if (current.current === wallet) done?.(result);
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return { busy, run, wallet, message, setMessage };
}

/** Verify access for the mint in the field; with no wallet, the way to connect one. */
export function VerifyCreator({ mint }: { mint?: string }) {
  const { busy, run, message, setMessage, wallet } = useCreator();
  const { openConnect } = useWallet();
  if (wallet && !mint) return null;
  return (
    <div className="creator-verify">
      <Button
        variant="quiet"
        size="small"
        disabled={busy}
        onClick={() =>
          mint
            ? run({ action: "verify", mint }, () =>
                setMessage(
                  "Access verified for this mint. Open Design page, then Edit page. Sign each change.",
                ),
              )
            : openConnect()
        }
      >
        {wallet ? "Verify access" : "Connect to verify access"}
      </Button>
      {(busy || message) && (
        <p role="status">{busy ? "Checking project approval. Sign the request in your wallet…" : message}</p>
      )}
    </div>
  );
}

/** The pages this wallet saved, each reopened in the studio; with no wallet, what connecting one shows. */
export function MyPages({ open }: { open: (page: Owned) => void }) {
  const { busy, run, wallet, message } = useCreator();
  const list = usePageList(wallet?.address);
  return (
    <section className="my-pages" aria-labelledby="my-pages">
      <h2 id="my-pages">My Token Packs</h2>
      {!wallet && <p>Connect your wallet to see the pages you saved.</p>}
      {wallet && !list && (
        <Button variant="quiet" size="small" disabled={busy} onClick={() => run({ action: "list" })}>
          Show my pages
        </Button>
      )}
      {message && <p role="alert">{message}</p>}
      {list?.length === 0 && <p>No pages in this wallet yet.</p>}
      {!!list?.length && (
        <ul>
          {list.map((page) => (
            <li key={page.id}>
              <button
                type="button"
                className="saved-page"
                disabled={busy}
                onClick={() => run({ action: "read", id: page.id }, open)}
              >
                <SavedMark mint={page.mint} title={page.title} />
                <strong>{page.title}</strong>
                <span>{page.live ? "Published" : "Draft"}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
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
  initial,
  design,
  codes,
  select,
  prefer,
  setPrefer,
}: {
  initial?: Owned;
  design: Omit<Draft, "packs" | "prefer">;
  codes: string[];
  select: (codes: string[]) => void;
  prefer: string;
  setPrefer: (value: string) => void;
}) {
  const { busy, run, wallet, message, setMessage } = useCreator();
  const [saved, setSaved] = useState(initial);
  const [actions, setActions] = useState(initial?.draft.actions ?? actionsOff);
  const { data, error } = useTokenPacks(design.mint);
  const save = (action: string) =>
    run<Owned>(
      {
        action,
        id: saved?.id,
        revision: saved?.revision,
        draft: { ...design, packs: codes, prefer, actions },
      },
      (page) => {
        setSaved(page);
        setActions(page.draft.actions ?? actionsOff);
        setMessage(
          action === "publish" ? "Published" : action === "save" ? "Draft saved" : "Page unpublished",
        );
      },
    );
  const available = data?.packs.filter((p) => p.eligibility.state !== "unavailable") ?? [];
  return (
    <section className="creator-tools">
      <h3>Community page</h3>
      <p>Only the approved project wallet can save or publish. Sign each change to confirm access.</p>
      {error && <p role="alert">{error.message}</p>}
      {[...new Set(available.map((p) => p.price))].map((price) => (
        <Button
          key={price}
          size="small"
          onClick={() => select(available.filter((p) => p.price === price).map((p) => p.code))}
        >
          Only ${price} Packs
        </Button>
      ))}
      {data?.packs.map((p) => (
        <label key={p.code} className="creator-pack">
          <input
            type="checkbox"
            disabled={p.eligibility.state === "unavailable" && !codes.includes(p.code)}
            checked={codes.includes(p.code)}
            onChange={(e) =>
              select(e.target.checked ? [...codes, p.code] : codes.filter((c) => c !== p.code))
            }
          />
          <span>
            {p.franchise.label} · {p.name} · ${p.price}
            {p.eligibility.state !== "available" && <span> · {p.eligibility.reason}</span>}
          </span>
        </label>
      ))}
      {codes
        .filter((c) => data && !data.packs.some((p) => p.code === c))
        .map((c) => (
          <Button size="small" key={c} onClick={() => select(codes.filter((v) => v !== c))}>
            Remove unavailable {c}
          </Button>
        ))}
      <h3>Optional actions</h3>
      {(
        [
          ["split", "Pack Split"],
          ["borrow", "Borrow"],
          ["ripAgain", "Rip Again"],
        ] as const
      ).map(([key, label]) => (
        <label className="creator-action" key={key}>
          <input
            type="checkbox"
            checked={actions[key]}
            disabled={busy}
            onChange={(e) => setActions({ ...actions, [key]: e.target.checked })}
          />
          {label}
        </label>
      ))}
      <p>
        Pack Split is available on devnet only, when the Pack has seats Kasor can price. Borrow is off on
        token pages. Your preferences are saved, but Rip Again also needs Borrow and an eligible Card. It
        never sells a Card.
      </p>
      <p>Suggested payment · {suggestedPayment(prefer)}. Players choose at checkout.</p>
      <Button size="small" selected={!prefer} onClick={() => setPrefer("")}>
        Suggest USDC
      </Button>
      <Button size="small" selected={!!prefer} onClick={() => setPrefer(design.mint)}>
        Suggest destination token
      </Button>
      {!wallet ? (
        <Button onClick={() => save("save")}>Connect wallet</Button>
      ) : (
        <>
          <Button disabled={busy} onClick={() => save("save")}>
            Save draft
          </Button>
          <Button
            variant="primary"
            disabled={busy || !codes.length || codes.some((c) => !available.some((p) => p.code === c))}
            onClick={() => save("publish")}
          >
            {saved?.live ? "Publish changes" : "Publish"}
          </Button>
          {saved?.live && (
            <>
              <Share mint={saved.draft.mint} />
              <Button disabled={busy} onClick={() => save("unpublish")}>
                Unpublish · reset to automatic
              </Button>
            </>
          )}
          {saved && <Report key={wallet.address} id={saved.id} />}
        </>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
