"use client";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import {
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { createPortal, flushSync } from "react-dom";
import { Button } from "@/components/Button";
import { CategoryGlyph } from "@/components/CategoryGlyph";
import { Segmented } from "@/components/Segmented";
import { Creator } from "@/components/tokens/Creator";
import type { Holding } from "@/components/tokens/CreatorEntryView";
import { StudioPage } from "@/components/tokens/MintStore";

import { shortAddress } from "@/lib/accountMenu";
import type { TokenAppearance } from "@/lib/data/appearance";

import { usePackList } from "@/lib/data/packs";
import { logoAccentRead, mintIdentityRead } from "@/lib/data/tokenPacks";
import { formatPrice, type Pack } from "@/lib/packs";
import { CREATOR_PAGES } from "@/lib/routes";
import { KASOR_GOLD } from "@/lib/tokenAccent";
import { tokenSeal } from "@/lib/tokenMedallion";
import { layouts, type Owned, orderedPacks, pageLayout, studioDraft } from "@/lib/tokenPack/community";
import { TryRip } from "./TryRip";
import { groundFor, ink } from "./theme";
import { deviceSizes, editorLinks, linkFields } from "./validation";
import "./preview.css";
import { InPlace } from "@/components/InPlace";

type Device = keyof typeof deviceSizes;
const TABS = ["Preview", "Design", "Packs"] as const;
/** How long a finger holds a Pack's dots before the Pack moves with it. */
const HOLD_MS = 300;
type Tab = (typeof TABS)[number];
/**
 * On a phone the editor shows one tab at a time. Design and Packs sit on one history entry, so Android back returns to
 * Preview before it leaves the page.
 */
function useTab(starting: Tab) {
  const router = useRouter();
  const [tab, setTab] = useState(starting);
  useEffect(() => {
    // An entry kept from before a reload or a visit elsewhere is not one this editor pushed: back from it would leave.
    if (window.history.state?.studioTab) {
      const { studioTab: _, ...rest } = window.history.state;
      window.history.replaceState(rest, "");
    }
    const back = () => setTab(window.history.state?.studioTab ?? "Preview");
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  function show(next: Tab) {
    const open = window.history.state?.studioTab;
    if (next === "Preview" && open) return window.history.back();
    if (next !== "Preview") {
      if (open) window.history.replaceState({ ...window.history.state, studioTab: next }, "");
      else window.history.pushState({ studioTab: next }, "");
    }
    setTab(next);
  }
  /** Goes to another screen without leaving an open tab's entry behind for back to land on. */
  function leave(href: string) {
    if (!window.history.state?.studioTab) return router.replace(href);
    window.addEventListener("popstate", () => router.replace(href), { once: true });
    window.history.back();
  }
  return { tab, show, leave };
}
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
  onSaved,
  packs,
  device: starting = "Phone",
  tab: firstTab = "Preview",
  fixture = false,
}: {
  mint: string;
  metadata?: TokenAppearance;
  initial?: Owned;
  approved: boolean;
  onSaved?: (page: Owned) => void;
  packs: Pack[];
  device?: Device;
  tab?: Tab;
  fixture?: boolean;
}) {
  const [device, setDevice] = useState<Device>(starting);
  const { tab, show, leave } = useTab(firstTab);
  const [saved, setSaved] = useState(initial);
  const previous = initial?.draft;
  const [links, setLinks] = useState(() => linkFields(previous?.social ?? ""));
  const [accent, setAccent] = useState(previous?.color);
  const logo = useQuery(logoAccentRead(metadata?.image));
  const color = accent ?? KASOR_GOLD;
  const social = editorLinks(links);
  const invalid = social === undefined;
  const [layout, setLayout] = useState(pageLayout(previous?.layout));
  const [order, setOrder] = useState(previous?.arranged === true ? previous.packs : undefined);
  const catalogue = new Map<string, Pack[]>();
  for (const p of packs) {
    const key = p.category.id;
    if (!catalogue.has(key)) catalogue.set(key, []);
    catalogue.get(key)?.push(p);
  }
  // A first edit must start in the order buyers already see, even when a
  // franchise appears in several places in the catalogue.
  const rows = order
    ? orderedPacks(packs, [...order, ...packs.map((p) => p.code)])
    : previous
      ? packs
      : [...catalogue.values()].flat();
  // Keep adjacent Packs grouped for screen readers even when an owner splits a franchise.
  const groups: Pack[][] = [];
  for (const p of rows) {
    const last = groups.at(-1);
    if (last && last[0].category.id === p.category.id) last.push(p);
    else groups.push([p]);
  }
  const [position, announce] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const [target, setTarget] = useState<string>();
  // A finger on a Pack's dots scrolls the page unless it holds still first: only then is the Pack picked up.
  const held = useRef<{ y: number; lifted: boolean; timer?: number }>(undefined);
  function lift(p: Pack, grip: HTMLElement, pointerId: number) {
    if (!held.current) return;
    held.current.lifted = true;
    grip.setPointerCapture(pointerId);
    setTarget(p.code);
  }
  function drop() {
    clearTimeout(held.current?.timer);
    held.current = undefined;
    setTarget(undefined);
  }
  useEffect(() => {
    const rows = list.current;
    const still = (e: TouchEvent) => held.current?.lifted && e.preventDefault();
    rows?.addEventListener("touchmove", still, { passive: false });
    return () => rows?.removeEventListener("touchmove", still);
  }, []);
  function move(p: Pack, to: number) {
    const from = rows.indexOf(p);
    if (to === from || to < 0 || to >= rows.length) return;
    const next = rows.map((item) => item.code);
    next.splice(from, 1);
    next.splice(to, 0, p.code);
    setOrder(next);
    announce(`${p.name} ${formatPrice(p.price)}, position ${to + 1} of ${rows.length}`);
    requestAnimationFrame(() =>
      list.current?.querySelectorAll<HTMLButtonElement>(".studio-grip")[to]?.focus(),
    );
  }
  /** Scrolls while a dragged row nears an edge: the panel's on a wide screen, the page's between the tabs and the bar on a phone. */
  function scrollNear(y: number) {
    const panel = list.current?.closest<HTMLElement>("#studio-inputs");
    const grid = list.current?.closest(".studio-grid");
    if (!panel || !grid) return;
    const own = panel.scrollHeight > panel.clientHeight;
    const top = own
      ? panel.getBoundingClientRect().top
      : (grid.querySelector(".studio-tabs")?.getBoundingClientRect().bottom ?? 0);
    const bottom = own
      ? panel.getBoundingClientRect().bottom
      : (grid.querySelector(".creator-tools")?.getBoundingClientRect().top ?? window.innerHeight);
    const step = y < top + 32 ? -14 : y > bottom - 32 ? 14 : 0;
    if (own) panel.scrollTop += step;
    else if (step) window.scrollBy(0, step);
  }
  function rowAt(y: number) {
    const handles = Array.from(list.current?.querySelectorAll(".studio-grip") ?? []);
    const index = handles.findIndex((el) => el.getBoundingClientRect().bottom > y);
    return index === -1 ? rows.length - 1 : index;
  }
  const [selection, select] = useState(previous?.packs);
  const shown = selection ? rows.filter((p) => selection.includes(p.code)) : rows;
  const codes = shown.map((p) => p.code);
  const allSelected = packs.length > 0 && shown.length === packs.length;
  const draft = studioDraft(
    {
      mint,
      title: "",
      intro: "",
      social: social ?? "",
      color,
      ground: groundFor(color),
      packs: codes,
      arranged: true,
      prefer: previous?.prefer ?? "",
      actions: saved?.draft.actions,
      finish: "Classic",
      logo: "",
      wrapper: "",
      background: "",
      layout,
    },
    saved?.draft,
  );

  const token = {
    mint,
    name: metadata?.name ?? metadata?.symbol ?? mint,
    symbol: metadata?.symbol ?? "",
    image: metadata?.image,
  };
  if (!approved) return null;
  const state = saved?.live ? "Published" : "Draft";
  return (
    <div className="studio-grid" data-tab={tab}>
      <aside className="studio-drawer">
        <div className="studio-panel">
          <a
            className="studio-back"
            href={CREATOR_PAGES}
            onClick={(e) => {
              if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
              e.preventDefault();
              leave(CREATOR_PAGES);
            }}
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <path d="M15 5l-7 7 7 7" />
            </svg>
            Your communities
          </a>
          <div className="studio-heading">
            <h1 className="screen-title">
              <span className="studio-desk-only">Edit page</span>
              <span className="studio-phone-only">
                {metadata?.symbol || metadata?.name || shortAddress(mint)} page
              </span>
            </h1>
            <span className="studio-state" data-live={state === "Published"}>
              {state}
            </span>
          </div>
          <Segmented<Tab>
            className="studio-tabs"
            label="Part of the page"
            value={tab}
            onChange={show}
            options={TABS.map((t) => ({ value: t, label: t }))}
          />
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
            leave={leave}
            onInvalid={() => flushSync(() => show("Design"))}
            canPublish={codes.length > 0}
          >
            <div className="studio-part" data-part="Design">
              <h2>Layout</h2>
              <div className="studio-layouts">
                {layouts.map((option) => (
                  <Button
                    key={option}
                    size="text"
                    variant="quiet"
                    aria-pressed={layout === option}
                    onClick={() => setLayout(option)}
                  >
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 48 40"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                    >
                      <path
                        d={
                          {
                            Default: "M12 3h24v34H12z",
                            Gallery: "M6 4h16v14H6zM26 4h16v14H26zM6 22h16v14H6zM26 22h16v14H26z",
                            Compare: "M5 4h38v7H5zM5 16h38v7H5zM5 28h38v7H5z",
                            Showcase: "M5 4h10v9H5zM19 4h10v9H19zM33 4h10v9H33zM5 17h38v19H5z",
                          }[option]
                        }
                      />
                    </svg>
                    {option}
                  </Button>
                ))}
              </div>
            </div>
            <div className="studio-part" data-part="Packs">
              <span className="visually-hidden studio-position" role="status">
                {position}
              </span>
              <div className="studio-offer-heading">
                <h2>Packs offered</h2>
                <Button size="small" onClick={() => select(allSelected ? [] : packs.map((p) => p.code))}>
                  {allSelected ? "Clear" : "Select all"}
                </Button>
              </div>
              <p className="studio-phone-only">Hold the dots, then drag to change the order.</p>
              <div className="studio-packs" ref={list}>
                {groups.map((items) => (
                  <fieldset aria-label={items[0].category.label} key={items[0].code}>
                    {items.map((p) => (
                      <div key={p.code} className="studio-row" data-target={target === p.code || undefined}>
                        <Button
                          className="studio-grip"
                          variant="quiet"
                          size="text"
                          aria-label={`Move ${p.name} ${formatPrice(p.price)}. Drag or use up and down arrows.`}
                          aria-keyshortcuts="ArrowUp ArrowDown"
                          onKeyDown={(e: KeyboardEvent<HTMLButtonElement>) => {
                            if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
                            e.preventDefault();
                            move(p, rows.indexOf(p) + (e.key === "ArrowDown" ? 1 : -1));
                          }}
                          onPointerDown={(e: PointerEvent<HTMLButtonElement>) => {
                            if (e.button !== 0) return;
                            const grip = e.currentTarget;
                            const { pointerId } = e;
                            held.current = { y: e.clientY, lifted: false };
                            if (e.pointerType !== "touch" && e.pointerType !== "pen")
                              lift(p, grip, pointerId);
                            else
                              held.current.timer = window.setTimeout(() => lift(p, grip, pointerId), HOLD_MS);
                          }}
                          onPointerMove={(e: PointerEvent<HTMLButtonElement>) => {
                            const hold = held.current;
                            if (!hold) return;
                            if (!hold.lifted) {
                              if (Math.abs(e.clientY - hold.y) > 8) drop();
                              return;
                            }
                            scrollNear(e.clientY);
                            setTarget(rows[rowAt(e.clientY)].code);
                          }}
                          onPointerUp={(e: PointerEvent<HTMLButtonElement>) => {
                            if (held.current?.lifted) move(p, rowAt(e.clientY));
                            drop();
                          }}
                          onPointerCancel={drop}
                          onContextMenu={(e: MouseEvent) => e.preventDefault()}
                        >
                          <svg width="18" height="22" aria-hidden="true" fill="currentColor">
                            {[5, 13].map((x) =>
                              [4, 11, 18].map((y) => <circle key={y} cx={x} cy={y} r="2" />),
                            )}
                          </svg>
                        </Button>
                        <label>
                          <input
                            data-code={p.code}
                            aria-label={`${p.name} ${formatPrice(p.price)}`}
                            type="checkbox"
                            checked={codes.includes(p.code)}
                            onChange={(e) =>
                              select(
                                e.target.checked ? [...codes, p.code] : codes.filter((c) => c !== p.code),
                              )
                            }
                          />
                          <CategoryGlyph id={p.category.chip} />
                          <span className="studio-pack-name">{p.name}</span>
                          <span>{formatPrice(p.price)}</span>
                        </label>
                      </div>
                    ))}
                  </fieldset>
                ))}
              </div>
            </div>
            <div className="studio-part" data-part="Design">
              <div className="studio-colours">
                Colour
                <div>
                  {[
                    ...new Set([
                      KASOR_GOLD,
                      logo.data?.fromLogo ? logo.data.accent : KASOR_GOLD,
                      "#efaad1",
                      "#f5eee4",
                    ]),
                  ].map((c) => (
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
                <InPlace because="field">
                  Use HTTPS links without credentials, up to 600 characters total.
                </InPlace>
              )}
            </div>
          </Creator>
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
          <TryRip pack={shown[0]} seal={tokenSeal(metadata, draft)} mint={mint} />
        </div>
      </aside>
      <div className="studio-display">
        <p className="studio-phone-only">What buyers see. Change it in Design and Packs.</p>
        <DevicePage device={device}>
          <StudioPage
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
  onSaved,
  token,
}: {
  mint: string;
  initial?: Owned;
  approved: boolean;
  onSaved?: (page: Owned) => void;
  token?: Holding;
}) {
  const { data, isPending } = useQuery(mintIdentityRead(mint));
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
      mint={mint}
      metadata={data || token ? { ...token, ...data } : undefined}
      packs={packs ?? []}
      approved={approved}
    />
  );
}
