"use client";

import { isAddress } from "@solana/kit";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/Button";
import { PackFace } from "@/components/PackArt";
import { Rip3D } from "@/components/rip3d/Rip3D";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import { appearanceRead, type TokenAppearance } from "@/lib/data/appearance";
import { usePackList } from "@/lib/data/packs";
import { packArtFor } from "@/lib/packArt";
import { formatOdds, formatPrice, type Pack } from "@/lib/packs";
import { showQuietly } from "@/lib/quietFocus";
import { decorate, imageAt, ink, logoColor, type PouchDesign } from "./theme";
import { artwork, plain, socialLink } from "./validation";

import "./preview.css";

export default function Preview() {
  const [mint, setMint] = useState("");
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const [invalid, setInvalid] = useState(false);
  return (
    <main className="token-studio">
      <small>Kasor / Token Packs</small>
      <h1>Preview a branded Pack</h1>
      <p>Try a sample Reveal without connecting a wallet. Nothing is bought or published.</p>
      <form
        className="mint-line"
        onSubmit={(event) => {
          event.preventDefault();
          const value = String(new FormData(event.currentTarget).get("mint")).trim();
          setInvalid(!isAddress(value));
          setMint(isAddress(value) ? value : "");
        }}
      >
        <label>
          Destination mint
          <input
            disabled={!ready}
            name="mint"
            maxLength={64}
            onChange={() => {
              setMint("");
              setInvalid(false);
            }}
          />
        </label>
        <Button disabled={!ready} type="submit" variant="primary">
          Preview Pack
        </Button>
        {invalid && <p role="alert">Enter a valid Solana address.</p>}
      </form>
      {mint && <Draft key={mint} mint={mint} />}
    </main>
  );
}

function Draft({ mint }: { mint: string }) {
  const { data, isPending } = useQuery(appearanceRead(mint));
  const { packs, failed, saved, freshFailed, retry } = usePackList(undefined, { live: true });
  const [code, setCode] = useState("");
  const pack = packs?.find((p) => p.code === code) ?? packs?.[0];
  if (failed || packs?.length === 0) return <Button onClick={retry}>No Packs available · Retry</Button>;
  if (freshFailed) return <Button onClick={retry}>Couldn’t refresh Pack terms · Retry</Button>;
  if (saved || isPending || !pack) return <p role="status">Loading preview…</p>;
  return <Editor mint={mint} metadata={data} pack={pack} packs={packs ?? []} choose={setCode} />;
}
function Terms({ pack, mint }: { pack: Pack; mint: string }) {
  return (
    <section>
      <strong>Kasor · Preview · Unofficial community</strong>
      <p>
        Collector Crypt · {pack.category.label} · {formatPrice(pack.price)}
      </p>
      <p>{pack.tiers.map((t) => `${t.key}\u00a0${formatOdds(t.odds)}`).join(" · ")}</p>
      <p>
        Destination mint <code>{mint}</code>
      </p>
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
  mint: string;
  metadata?: TokenAppearance;
  pack: Pack;
  packs: Pack[];
  choose: (code: string) => void;
};

function Editor({ mint, metadata, pack, packs, choose }: EditorProps) {
  const fallback = plain(metadata?.name ?? "").slice(0, 42) || "Community Pack";
  const [name, setName] = useState(fallback);
  const [intro, setIntro] = useState("");
  const [social, setSocial] = useState("");
  const [logo, setLogo] = useState("");
  const [background, setBackground] = useState("");
  const [wrapper, setWrapper] = useState("");
  const [accent, setAccent] = useState("");
  const [ground, setGround] = useState("#101724");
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
  const title = plain(name) || fallback;
  const links = social.trim() ? social.trim().split(/\s+/).map(socialLink) : [];
  const mark = logo || token?.logo;
  return (
    <div className="studio-grid">
      <div className="studio-fields">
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
        <p>PNG or JPEG · 2 MB max · Stays on this device</p>
        <a href={ATTRIBUTION.url}>{ATTRIBUTION.text}</a>
      </div>
      <article className="studio-preview">
        <Terms pack={pack} mint={mint} />
        <div
          className="studio-stage"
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
          <Sample
            key={pack.code}
            pack={pack}
            mint={mint}
            title={title}
            color={color}
            mark={mark}
            wrapper={wrapper}
          />
        </div>
      </article>
    </div>
  );
}

const sample = { name: "Glimmer Otter PSA 9", imageUrl: "/slab-glimmer-otter.webp", details: [] };
type SampleProps = { pack: Pack; mint: string } & PouchDesign;

function Sample({ pack, mint, title, color, mark, wrapper }: SampleProps) {
  const [face, setFace] = useState("");
  const [step, setStep] = useState<"pack" | "rip" | "card">("pack");
  const dialog = useRef<HTMLDialogElement>(null);
  const category = pack.category.label;
  const base = packArtFor({ price: pack.price, name: pack.name, category });
  useEffect(() => {
    let active = true;
    setFace("");
    const timer = setTimeout(() => {
      void decorate(base, { color, title, mark, wrapper })
        .catch(() => base)
        .then((url) => {
          if (active) setFace(url);
        });
    }, 80);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [base, color, title, mark, wrapper]);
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
          <Button ref={again} onClick={() => setStep("pack")}>
            Try again
          </Button>
        </>
      ) : (
        <>
          <div className="studio-foil">
            <PackFace src={face || base} price={pack.price} category={category} />
          </div>
          <Button
            variant="primary"
            disabled={!face}
            onClick={() => {
              if (dialog.current) showQuietly(dialog.current);
              setStep("rip");
            }}
          >
            Try Reveal
          </Button>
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
