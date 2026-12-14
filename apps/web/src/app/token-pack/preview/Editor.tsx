"use client";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/Button";
import { CategoryGlyph } from "@/components/CategoryGlyph";
import { Segmented } from "@/components/Segmented";
import { Creator } from "@/components/tokens/Creator";
import type { Holding } from "@/components/tokens/CreatorEntryView";
import { StudioPage } from "@/components/tokens/MintStore";
import { usePouch } from "@/components/tokens/usePouch";
import type { TokenAppearance } from "@/lib/data/appearance";
import { appearanceRead } from "@/lib/data/appearance";
import { usePackList } from "@/lib/data/packs";
import { logoAccentRead, tokenPacksRead } from "@/lib/data/tokenPacks";
import { formatPrice, type Pack } from "@/lib/packs";
import { type Owned, studioDraft } from "@/lib/tokenPack/community";
import { TryRip } from "./TryRip";
import { groundFor, ink, paletteFor } from "./theme";
import { deviceSizes, editorLinks, linkFields, plain } from "./validation";
import "./preview.css";

type Device = keyof typeof deviceSizes;
function DevicePage({ device, children }: { device: Device; children: ReactNode }) {
  const [width, height] = deviceSizes[device];
  const frame = useRef<HTMLIFrameElement>(null);
  const [body, setBody] = useState<HTMLElement>();
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const el = frame.current;
    const doc = el?.contentDocument;
    if (!el || !doc || !el.parentElement) return;
    doc.documentElement.className = document.documentElement.className;
    doc.body.className = document.body.className;
    doc.documentElement.style.setProperty("--screen-h", `${height}px`);
    const styles = Array.from(document.querySelectorAll('style,link[rel="stylesheet"]'), (n) =>
      n.cloneNode(true),
    );
    doc.head.replaceChildren(...styles);
    const compact = window.matchMedia("(max-width: 800px)");
    const sync = () => doc.documentElement.classList.toggle("sheet-preview", compact.matches);
    sync();
    compact.addEventListener("change", sync);
    setBody(doc.body);
    const observer = new ResizeObserver(([entry]) => setScale(entry.contentRect.width / width));
    observer.observe(el.parentElement);
    return () => {
      observer.disconnect();
      compact.removeEventListener("change", sync);
    };
  }, [width, height]);
  return (
    <div className="studio-device" data-device={device} data-ready={body ? "" : undefined}>
      <div className="studio-screen" style={{ aspectRatio: `${width}/${height}` }}>
        <iframe
          ref={frame}
          title={`${device} preview`}
          tabIndex={-1}
          width={width}
          height={height}
          style={{ transform: `scale(${scale})` }}
        />
        {body && createPortal(children, body)}
      </div>
    </div>
  );
}

export function Editor({
  mint,
  metadata,
  initial,
  approved,
  retryAccess,
  onSaved,
  packs,
  device: starting = "Phone",
  sheet = false,
  fixture = false,
}: {
  mint: string;
  metadata?: TokenAppearance;
  initial?: Owned;
  approved: boolean;
  retryAccess?: () => void;
  onSaved?: (page: Owned) => void;
  packs: Pack[];
  device?: Device;
  sheet?: boolean;
  fixture?: boolean;
}) {
  const [device, setDevice] = useState<Device>(starting);
  const [editing, setEditing] = useState(sheet);
  const [saved, setSaved] = useState(initial);
  const previous = initial?.draft;
  const [name, setName] = useState(previous?.title ?? metadata?.name ?? metadata?.symbol ?? "");
  const [intro, setIntro] = useState(previous?.intro ?? "");
  const [links, setLinks] = useState(() => linkFields(previous?.social ?? ""));
  const [accent, setAccent] = useState(previous?.color);
  const logo = useQuery(logoAccentRead(metadata?.image));
  const suggested = logo.data?.fromLogo ? logo.data.accent : paletteFor(mint);
  const color = accent ?? suggested;
  const social = editorLinks(links);
  const invalid = !plain(name) || (!!intro && !plain(intro)) || social === undefined;
  const read = useQuery({ ...tokenPacksRead(mint), enabled: !fixture });
  const allowed = (code: string) =>
    fixture || read.data?.packs.some((p) => p.code === code && p.eligibility.state !== "unavailable");
  const [selection, select] = useState(previous?.packs);
  const codes = selection ?? [(packs.find((p) => allowed(p.code)) ?? packs[0]).code];
  const shown = packs.filter((p) => codes.includes(p.code));
  const draft = studioDraft(
    {
      mint,
      title: plain(name),
      intro: plain(intro),
      social: social ?? "",
      color,
      ground: groundFor(color),
      packs: codes,
      prefer: previous?.prefer ?? "",
      actions: saved?.draft.actions,
      finish: "Classic",
      logo: "",
      wrapper: "",
      background: "",
      layout: "Default",
    },
    saved?.draft,
  );
  const face = usePouch(shown[0], draft);
  const token = {
    mint,
    name: metadata?.name ?? name,
    symbol: metadata?.symbol ?? "",
    image: metadata?.image,
  };
  const state = retryAccess
    ? "Couldn't check access"
    : !approved
      ? "Preview only"
      : saved?.live
        ? "Published"
        : "Draft";
  return (
    <div className="studio-grid">
      <aside className="studio-drawer" data-expanded={editing}>
        <div className="studio-panel">
          <div className="studio-heading">
            <h1>Edit page</h1>
            <span className="studio-state" data-live={state === "Published"}>
              {state}
            </span>
            <Button
              className="sheet-toggle"
              size="small"
              aria-expanded={editing}
              aria-controls="studio-inputs"
              onClick={() => setEditing(!editing)}
            >
              {editing ? "Done" : "Edit page"}
            </Button>
          </div>
          <div id="studio-inputs">
            {retryAccess && (
              <Button size="small" onClick={retryAccess}>
                Retry
              </Button>
            )}
            <label>
              Name
              <input name="community" value={name} maxLength={42} onChange={(e) => setName(e.target.value)} />
            </label>
            <label>
              Intro
              <input name="intro" maxLength={160} value={intro} onChange={(e) => setIntro(e.target.value)} />
            </label>
            {(!plain(name) || (!!intro && !plain(intro))) && (
              <span role="alert">Use a name and plain text without markup.</span>
            )}
            <div className="studio-colours">
              Colour
              <div>
                {[...new Set([suggested, "#efaad1", "#f5eee4", "#14181d"])].map((c) => (
                  <label key={c} style={{ background: c, color: ink(c) }}>
                    <input
                      type="radio"
                      name="colour"
                      aria-label={`Colour ${c}`}
                      checked={color === c}
                      onChange={() => setAccent(c)}
                    />
                    {color === c ? "✓" : ""}
                  </label>
                ))}
                <label>
                  + Custom
                  <input
                    type="color"
                    name="accent"
                    value={color}
                    onChange={(e) => setAccent(e.target.value)}
                  />
                </label>
              </div>
            </div>
            <h2>Links</h2>
            {["Site", "X", "Telegram"].map((label, i) => (
              <label key={label}>
                {label}
                <input
                  name={label}
                  maxLength={600}
                  placeholder={["example.com", "@name", "t.me/name"][i]}
                  value={links[i]}
                  onChange={(e) => setLinks(links.map((v, j) => (i === j ? e.target.value : v)))}
                />
              </label>
            ))}
            {social === undefined && (
              <span role="alert">Use HTTPS links without credentials, up to 600 characters total.</span>
            )}
            <h2>Packs offered</h2>
            {read.error && <p role="alert">{read.error.message}</p>}
            <div className="studio-packs">
              {packs.map((p) => (
                <label key={p.code}>
                  <input
                    data-code={p.code}
                    aria-label={`${p.name} ${formatPrice(p.price)}`}
                    type="checkbox"
                    checked={codes.includes(p.code)}
                    disabled={!!read.data && !allowed(p.code) && !codes.includes(p.code)}
                    onChange={(e) =>
                      select(e.target.checked ? [...codes, p.code] : codes.filter((c) => c !== p.code))
                    }
                  />
                  <CategoryGlyph id={p.category.chip} />
                  <span>
                    {p.category.label} {formatPrice(p.price)}
                  </span>
                  {
                    read.data?.packs.find(
                      (item) => item.code === p.code && item.eligibility.state === "unavailable",
                    )?.eligibility.reason
                  }
                </label>
              ))}
              {codes
                .filter((c) => !packs.some((p) => p.code === c))
                .map((c) => (
                  <Button key={c} size="small" onClick={() => select(codes.filter((v) => v !== c))}>
                    Remove unavailable {c}
                  </Button>
                ))}
            </div>
            <Creator
              saved={saved}
              onSaved={(page) => {
                setSaved(page);
                onSaved?.(page);
              }}
              draft={draft}
              approved={approved}
              invalid={invalid}
              fixture={fixture}
              canPublish={codes.length > 0 && codes.every(allowed) && shown.length === codes.length}
            />
          </div>
        </div>
        <div className="studio-switch">
          <Segmented<Device>
            label="Preview device"
            value={device}
            onChange={setDevice}
            options={(["Phone", "Laptop"] as const).map((d) => ({
              value: d,
              label: (
                <>
                  <svg
                    width="21"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    aria-hidden="true"
                  >
                    {d === "Phone" ? (
                      <>
                        <rect x="6" y="2" width="12" height="20" rx="2" />
                        <path d="M10 19h4" />
                      </>
                    ) : (
                      <>
                        <rect x="3" y="4" width="18" height="13" rx="2" />
                        <path d="M1 20h22" />
                      </>
                    )}
                  </svg>
                  {d}
                </>
              ),
            }))}
          />
          <TryRip pack={shown[0]} face={face} color={color} />
        </div>
      </aside>
      <div className="studio-display">
        <DevicePage device={device}>
          <StudioPage
            face={face}
            page={{ draft, id: saved?.id ?? "preview", revision: saved?.revision ?? 0 }}
            packs={shown}
            token={token}
          />
        </DevicePage>
      </div>
    </div>
  );
}

export function Draft({
  mint,
  initial,
  approved,
  retryAccess,
  onSaved,
  token,
}: {
  mint: string;
  initial?: Owned;
  approved: boolean;
  retryAccess?: () => void;
  onSaved?: (page: Owned) => void;
  token?: Holding;
}) {
  const { data, isPending } = useQuery(appearanceRead(mint));
  const { packs, failed, saved, freshFailed, retry } = usePackList(undefined, { live: true });
  const code = initial?.draft.packs[0];
  const pack = packs?.find((p) => p.code === code) ?? packs?.[0];
  if (failed || packs?.length === 0) return <Button onClick={retry}>No Packs available · Retry</Button>;
  if (freshFailed) return <Button onClick={retry}>Couldn’t refresh Pack terms · Retry</Button>;
  if (saved || isPending || !pack) return <p role="status">Loading preview…</p>;
  return (
    <Editor
      initial={initial}
      onSaved={onSaved}
      retryAccess={retryAccess}
      mint={mint}
      metadata={{ ...token, ...data }}
      packs={packs ?? []}
      approved={approved}
    />
  );
}
