"use client";

import { useQuery } from "@tanstack/react-query";
import { type CSSProperties, useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/Button";
import { CopyButton } from "@/components/developers/CopyButton";
import { PackFace } from "@/components/PackArt";
import { PackCarousel } from "@/components/PackCarousel";
import { Rip3D } from "@/components/rip3d/Rip3D";
import { PackChoices } from "@/components/tokens/CommunityPage";
import { Creator, MyPages, VerifyCreator } from "@/components/tokens/Creator";
import { CreatorEntryView, type MintLookup, mintLookup } from "@/components/tokens/CreatorEntryView";
import { useWallet } from "@/components/WalletContext";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import { appearanceRead, type TokenAppearance } from "@/lib/data/appearance";
import { usePackList } from "@/lib/data/packs";
import { packArtFor } from "@/lib/packArt";
import { formatOdds, formatPrice, type Pack } from "@/lib/packs";
import { showQuietly } from "@/lib/quietFocus";
import { type Layout, layouts, type Owned, suggestedPayment } from "@/lib/tokenPack/community";
import { mintFromText } from "@/lib/tokenPack/mintFromText";
import { decorate, type Finish, imageAt, ink, logoColor } from "./theme";
import { artwork, plain, socialLink } from "./validation";

import "./preview.css";

export default function Preview() {
  const { wallet } = useWallet();
  const [owner, setOwner] = useState<string>();
  const [initial, load] = useState<Owned>();
  const [mint, setMint] = useState("");
  useEffect(() => {
    if (wallet && mint && !owner) setOwner(wallet.address);
    if (owner && owner !== wallet?.address) {
      load(undefined);
      setMint("");
      setOwner(undefined);
    }
  }, [mint, owner, wallet]);
  const [text, setText] = useState("");
  const candidate = mintFromText(text);
  const lookup = useMintLookup(candidate);
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const [invalid, setInvalid] = useState(false);
  return (
    <main className="token-studio">
      <div hidden={!!mint}>
        <CreatorEntryView
          ready={ready}
          text={text}
          onText={(next) => {
            setText(next);
            setMint("");
            setInvalid(false);
          }}
          lookup={lookup}
          invalid={invalid}
          onPreview={() => {
            setInvalid(!candidate);
            setMint(candidate ?? "");
          }}
        >
          {!mint && candidate && <VerifyCreator key={candidate + wallet?.address} mint={candidate} />}
          <MyPages
            key={wallet?.address}
            open={(page) => {
              setOwner(wallet?.address);
              load(page);
              setMint(page.draft.mint);
            }}
          />
        </CreatorEntryView>
      </div>
      {mint && (
        <div className="studio-bar">
          <span>Kasor</span>
          <Button
            size="small"
            onClick={() => {
              load(undefined);
              setOwner(undefined);
              setMint("");
            }}
          >
            Change mint
          </Button>
          <span>Preview · nothing is paid</span>
        </div>
      )}
      {mint && (!owner || owner === wallet?.address) && <Draft initial={initial} key={mint} mint={mint} />}
    </main>
  );
}

/** The token details for the field's mint, read once typing has paused: a mint typed by hand is valid one letter early. */
function useMintLookup(mint: string | undefined): MintLookup {
  const [settled, settle] = useState(mint);
  useEffect(() => {
    const timer = setTimeout(() => settle(mint), 400);
    return () => clearTimeout(timer);
  }, [mint]);
  const current = settled === mint ? mint : undefined;
  const read = useQuery({ ...appearanceRead(current ?? ""), enabled: !!current });
  return mintLookup(mint, current ? read : { isError: false });
}

function Draft({ mint, initial }: { mint: string; initial?: Owned }) {
  const { data, isPending } = useQuery(appearanceRead(mint));
  const { packs, failed, saved, freshFailed, retry } = usePackList(undefined, { live: true });
  const [code, setCode] = useState(initial?.draft.packs[0] ?? "");
  const pack = packs?.find((p) => p.code === code) ?? packs?.[0];
  if (failed || packs?.length === 0) return <Button onClick={retry}>No Packs available · Retry</Button>;
  if (freshFailed) return <Button onClick={retry}>Couldn’t refresh Pack terms · Retry</Button>;
  if (saved || isPending || !pack) return <p role="status">Loading preview…</p>;
  return (
    <Editor initial={initial} mint={mint} metadata={data} pack={pack} packs={packs ?? []} choose={setCode} />
  );
}
function Terms({ pack, mint, symbol }: { pack: Pack; mint: string; symbol?: string }) {
  return (
    <section>
      <strong>{pack.name}</strong> · Sold by Kasor
      <p>
        Collector Crypt · {pack.category.label} · {formatPrice(pack.price)}
      </p>
      <p>{pack.tiers.map((t) => `${t.key}\u00a0${formatOdds(t.odds)}`).join(" · ")}</p>
      <p>
        {symbol !== undefined ? (
          <>
            {symbol ? `You receive $${symbol}` : "Destination"} ·{" "}
            <code title={mint}>
              {mint.slice(0, 4)}…{mint.slice(-4)}
            </code>{" "}
            <CopyButton label="Copy mint" text={mint} />
          </>
        ) : (
          <>
            Destination mint <code>{mint}</code>
          </>
        )}
      </p>
      <small>Kasor · Preview · Unofficial community page</small>
    </section>
  );
}

function Upload({ label, onChange }: { label: string; onChange: (url: string) => void }) {
  const [bad, setBad] = useState(false);
  const revision = useRef(0);
  return (
    <label>
      {label}
      <input
        type="file"
        accept="image/png,image/jpeg"
        onChange={async (e) => {
          const current = ++revision.current;
          const file = e.target.files?.[0];
          setBad(false);
          onChange("");
          if (!file) return;
          try {
            const url = await artwork(file);
            if (current === revision.current) onChange(url);
          } catch {
            if (current === revision.current) setBad(true);
          }
        }}
      />
      {bad && <span role="alert">Choose a PNG or JPEG up to 2 MB and 4096 px per side.</span>}
    </label>
  );
}

type EditorProps = {
  initial?: Owned;
  mint: string;
  metadata?: TokenAppearance;
  pack: Pack;
  packs: Pack[];
  choose: (code: string) => void;
};

function Editor({ mint, metadata, pack, packs, choose, initial }: EditorProps) {
  const draft = initial?.draft;
  const [layout, setLayout] = useState<Layout>(draft?.layout ?? "Default");
  const [codes, select] = useState(draft?.packs ?? [pack.code]);
  const [prefer, setPrefer] = useState(draft?.prefer === mint ? mint : "");
  const [managing, manage] = useState(!!initial);
  const selected = packs.filter((p) => codes.includes(p.code));
  const fallback = plain(metadata?.name ?? "").slice(0, 42) || "Community Pack";
  const [name, setName] = useState(draft?.title ?? fallback);
  const [intro, setIntro] = useState(draft?.intro ?? "");
  const [social, setSocial] = useState(draft?.social ?? "");
  const [logo, setLogo] = useState(draft?.logo ?? "");
  const [background, setBackground] = useState(draft?.background ?? "");
  const [wrapper, setWrapper] = useState(draft?.wrapper ?? "");
  const [accent, setAccent] = useState(draft?.color ?? "");
  const [customGround, setGround] = useState(draft?.ground ?? "");
  const [finish, setFinish] = useState<Finish>(draft?.finish ?? "Foil");
  const [editing, setEditing] = useState(false);
  const [device, setDevice] = useState("Phone");
  const opener = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => {
    setEditing(false);
    opener.current?.closest("aside")?.scrollTo({ top: 0, behavior: "instant" });
    opener.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (!editing) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !document.querySelector("dialog[open]")) close();
    };
    window.addEventListener("keydown", dismiss);
    return () => window.removeEventListener("keydown", dismiss);
  }, [editing, close]);
  const [token, setToken] = useState<{ logo: string; color?: string }>();
  useEffect(() => {
    let active = true;
    setToken(undefined);
    const src = metadata?.image;
    if (src)
      imageAt(src)
        .then((image) => {
          if (active) setToken({ logo: src, color: logoColor(image) });
        })
        .catch(() => {
          if (active) setToken(undefined);
        });
    return () => {
      active = false;
    };
  }, [metadata?.image]);
  const paletteIndex = Number.parseInt(mint.slice(0, 4), 36) % 4;
  const color = accent || token?.color || ["#e5bc73", "#6ee7cf", "#a9a2ff", "#ff9774"][paletteIndex];
  const ground =
    customGround ||
    `#${[1, 3, 5].map((i) => (9 + Math.round(Number.parseInt(color.slice(i, i + 2), 16) * 0.07)).toString(16).padStart(2, "0")).join("")}`;
  const title = plain(name) || fallback;
  const links = social.trim() ? social.trim().split(/\s+/).map(socialLink) : [];
  const mark = logo || token?.logo;
  const symbol = plain(metadata?.symbol ?? "")
    .replace(/^\$/, "")
    .slice(0, 16);
  const [face, setFace] = useState("");
  const category = pack.category.label;
  const base = packArtFor({ price: pack.price, name: pack.name, category });
  useEffect(() => {
    let active = true;
    setFace("");
    const timer = setTimeout(() => {
      void decorate(base, { color, title, mark, wrapper, finish, ground })
        .catch(() => base)
        .then((url) => {
          if (active) setFace(url);
        });
    }, 80);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [base, color, title, mark, wrapper, finish, ground]);

  return (
    <div
      className="studio-grid"
      data-device={device}
      style={{ "--page-ground": ground, "--theme": color, "--theme-ink": ink(color) } as CSSProperties}
    >
      <div className="studio-switch">
        {["Phone", "Laptop"].map((d) => (
          <Button
            size="small"
            key={d}
            selected={device === d}
            aria-pressed={device === d}
            onClick={() => setDevice(d)}
          >
            {d}
          </Button>
        ))}
      </div>
      <aside className="studio-drawer" data-expanded={editing}>
        <div className="studio-tools">
          <Button
            variant="quiet"
            size="small"
            ref={opener}
            aria-expanded={editing}
            aria-controls="studio-inputs"
            onClick={() => (editing ? close() : setEditing(true))}
          >
            Edit page
          </Button>
          {["#5bc85b", "#28b8bf", "#547eff", "#a377f9", "#cea457"].map((swatch) => (
            <Button
              key={swatch}
              size="small"
              aria-label={`Accent ${swatch}`}
              aria-pressed={color === swatch}
              className="studio-swatch"
              style={{ "--swatch": swatch } as CSSProperties}
              onClick={() => setAccent(swatch)}
            />
          ))}
        </div>
        <div className="studio-finishes">
          <span>Wrapper</span>
          {(["Foil", "Poster", "Classic"] as const).map((style) => (
            <Button size="small" key={style} aria-pressed={finish === style} onClick={() => setFinish(style)}>
              {/* biome-ignore lint/performance/noImgElement: small local Pouch samples */}
              <img
                alt=""
                src={
                  style === "Poster"
                    ? packArtFor({ name: pack.name, price: pack.price })
                    : style === "Foil"
                      ? "/packs/pack-25.webp"
                      : "/packs/pack-50.webp"
                }
              />
              {style}
            </Button>
          ))}
        </div>
        <div className="studio-fields" id="studio-inputs" hidden={!editing}>
          <Button size="small" onClick={close}>
            Done editing
          </Button>
          <label>
            Pack
            <select value={pack.code} onChange={(e) => choose(e.target.value)}>
              {packs.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.name} · {formatPrice(p.price)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Layout
            <select value={layout} onChange={(e) => setLayout(e.target.value as Layout)}>
              {layouts.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
          <label>
            Community name
            <input name="community" maxLength={42} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            Introduction
            <input name="intro" maxLength={160} value={intro} onChange={(e) => setIntro(e.target.value)} />
          </label>
          {((name && !plain(name)) || (intro && !plain(intro))) && (
            <span role="alert">Use plain text without markup.</span>
          )}
          <label>
            Social links · up to three, separated by spaces
            <input name="social" value={social} maxLength={600} onChange={(e) => setSocial(e.target.value)} />
          </label>
          {(links.length > 3 || links.includes(undefined)) && (
            <span role="alert">Use up to three HTTPS links without credentials.</span>
          )}
          <div className="studio-colors">
            <label>
              Accent
              <input type="color" name="accent" value={color} onChange={(e) => setAccent(e.target.value)} />
            </label>
            <label>
              Background
              <input type="color" name="ground" value={ground} onChange={(e) => setGround(e.target.value)} />
            </label>
          </div>
          <Upload label="Logo" onChange={setLogo} />
          <Upload label="Background image" onChange={setBackground} />
          <Upload label="3D Pouch artwork" onChange={setWrapper} />
          <p>PNG or JPEG · 2 MB max · Uploaded when you save or publish</p>
          {managing ? (
            <Creator
              initial={initial}
              codes={codes}
              select={(next) => {
                select(next);
                if (next.length && !next.includes(pack.code)) choose(next[0]);
              }}
              prefer={prefer}
              setPrefer={setPrefer}
              design={{
                layout,
                mint,
                title: name,
                logo,
                wrapper,
                background,
                social,
                intro,
                finish,
                ground,
                color,
              }}
            />
          ) : (
            <Button
              onClick={() => {
                select([pack.code]);
                manage(true);
              }}
            >
              Choose Packs and publish
            </Button>
          )}
          <a href={ATTRIBUTION.url}>{ATTRIBUTION.text}</a>
        </div>
        {!editing && (
          <div className="studio-folds">
            {["Name", "Intro", "Links"].map((word, i) => (
              <Button
                size="small"
                variant="quiet"
                key={word}
                onClick={() => {
                  setEditing(true);
                  requestAnimationFrame(() =>
                    document
                      .querySelector<HTMLInputElement>(`input[name="${["community", "intro", "social"][i]}"]`)
                      ?.focus(),
                  );
                }}
              >
                {word}
              </Button>
            ))}
          </div>
        )}
      </aside>
      {["Phone", "Laptop"].map((size) => (
        <article className="studio-preview" key={size} data-size={size} aria-label={`${size} preview`}>
          <div
            className="studio-stage"
            data-layout={layout}
            style={{
              backgroundColor: ground,
              color: ink(ground),
              backgroundImage: background ? `url(${background})` : undefined,
            }}
          >
            <header style={{ backgroundColor: ground }}>
              <strong style={{ backgroundColor: color, color: ink(color) }}>
                {mark ? (
                  // biome-ignore lint/performance/noImgElement: local artwork or a decoded token logo
                  <img alt="" src={mark} />
                ) : (
                  Array.from(title)[0]
                )}
              </strong>
              <h2>{title}</h2>
              <p>{plain(intro)}</p>
              {links.length <= 3 &&
                links.map(
                  (url, i) =>
                    url &&
                    links.findIndex((link) => link?.href === url.href) === i && (
                      <a key={url.href} href={url.href} target="_blank" rel="noopener noreferrer">
                        {url.hostname}
                      </a>
                    ),
                )}
            </header>
            {managing && <p style={{ background: ground }}>Suggested payment · {suggestedPayment(prefer)}</p>}
            {layout !== "Default" && (!managing || selected.length > 0) && (
              <PackChoices
                layout={layout}
                packs={managing ? selected : [pack]}
                chosen={pack.code}
                choose={choose}
                accent={color}
              />
            )}
            {managing && !codes.includes(pack.code) ? (
              <p style={{ background: ground }}>Select a Pack to preview.</p>
            ) : (
              <Sample
                carousel={
                  managing && layout === "Default" ? (
                    <PackCarousel
                      packs={selected}
                      index={selected.findIndex((p) => p.code === pack.code)}
                      onIndex={(i) => choose(selected[i].code)}
                      onOpen={(i) => choose(selected[i].code)}
                      leaving={false}
                      face={face || base}
                    />
                  ) : undefined
                }
                key={pack.code}
                pack={pack}
                mint={mint}
                face={face}
                base={base}
                color={color}
                symbol={symbol}
              />
            )}
          </div>
        </article>
      ))}
    </div>
  );
}

const sample = { name: "Glimmer Otter PSA 9", imageUrl: "/slab-glimmer-otter.webp", details: [] };
type SampleProps = {
  carousel?: React.ReactNode;
  pack: Pack;
  mint: string;
  face: string;
  base: string;
  color: string;
  symbol: string;
};

function Sample({ carousel, pack, mint, face, base, color, symbol }: SampleProps) {
  const [step, setStep] = useState<"pack" | "rip" | "card">("pack");
  const dialog = useRef<HTMLDialogElement>(null);
  const category = pack.category.label;
  const again = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (step === "card") again.current?.focus();
  }, [step]);
  return (
    <>
      {step === "card" ? (
        <>
          <div className="studio-card">
            {/* biome-ignore lint/performance/noImgElement: bundled sample Card */}
            <img src={sample.imageUrl} alt={sample.name} />
            <h3>Sample Reveal · {sample.name}</h3>
            <p>No Card was purchased. No tokens were sent.</p>
          </div>
          <Terms pack={pack} mint={mint} symbol={symbol} />
          <Button ref={again} onClick={() => setStep("pack")}>
            Try again
          </Button>
        </>
      ) : (
        <>
          {carousel ?? (
            <div className="studio-foil">
              <PackFace src={face || base} price={pack.price} category={category} />
            </div>
          )}
          <Terms pack={pack} mint={mint} symbol={symbol} />
          <div className="studio-actions">
            <Button disabled variant="primary" className="studio-try">
              Rip · {formatPrice(pack.price)} <span>Preview</span>
            </Button>
            <Button
              size="compact"
              disabled={!face}
              onClick={() => {
                if (dialog.current) showQuietly(dialog.current);
                setStep("rip");
              }}
            >
              Try Reveal
            </Button>
          </div>
        </>
      )}
      <dialog className="studio-rip" aria-label="Sample Reveal" ref={dialog} onCancel={() => setStep("pack")}>
        {step === "rip" && (
          <>
            <Rip3D
              price={pack.price}
              category={category}
              pouchArt={face}
              accent={color}
              card={sample}
              getSlabRect={() => undefined}
              onHandOver={() => {}}
              onDone={() => {
                dialog.current?.close();
                setStep("card");
              }}
            />
            <Terms pack={pack} mint={mint} />
          </>
        )}
      </dialog>
    </>
  );
}
