"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { PRODUCT_NAME } from "@/lib/brand";
import {
  type ShareChoice,
  type ShareFacts,
  type ShareFigures,
  type ShareLines,
  shareFigures,
  shareLines,
} from "@/lib/shareCard";
import { renderShareImage, shareSite } from "@/lib/shareImage";
import { type ShareTarget, shareIntent } from "@/lib/shareTargets";
import { useCardNames } from "@/lib/useCardNames";
import { Button, buttonClass } from "./Button";
import { Dialog } from "./Dialog";
import { Segmented } from "./Segmented";

type Render = (
  lines: ShareLines,
  input: { imageUrl?: string; site: string; figures?: ShareFigures },
) => Promise<Blob>;
/** What the last copy did: for Copy image itself, or before a platform opened. */
type Copied = { by: "button" | "platform"; ok: boolean } | undefined;

/** The file name of a shared card: the product and the Card's first characters. */
const fileName = (card: string) => `${PRODUCT_NAME.toLowerCase()}-${card.slice(0, 8)}.png`;

const CHOICES: { value: ShareChoice; label: string }[] = [
  { value: "pnl", label: "PNL" },
  { value: "roi", label: "ROI" },
  { value: "both", label: "PNL & ROI" },
];

const PLATFORMS: { target: ShareTarget; name: string; label: string }[] = [
  { target: "x", name: "Post on X", label: "X" },
  { target: "telegram", name: "Share on Telegram", label: "Telegram" },
  { target: "whatsapp", name: "Share on WhatsApp", label: "WhatsApp" },
];

/** The card's words in one line: its alt text and the post. "SOL Perpetual Long 3x: +2.00 USDC, +10.00%". */
function summary(lines: ShareLines, figures: ShareFigures | undefined): string {
  if (!figures) return lines.headline;
  const head = [figures.title, figures.side?.label, figures.leverage].filter(Boolean).join(" ");
  return `${head}: ${[figures.hero, figures.sub].filter(Boolean).join(", ")}`;
}

async function copyPng(blob: Blob): Promise<boolean> {
  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    return true;
  } catch {
    return false;
  }
}

/** The browser can hand a PNG to the phone's own share sheet. */
function sharesFiles(): boolean {
  try {
    const probe = new File([new Uint8Array(1)], "probe.png", { type: "image/png" });
    return typeof navigator.share === "function" && navigator.canShare?.({ files: [probe] }) === true;
  } catch {
    return false;
  }
}

/**
 * Share on a closed Loan's receipt: a sheet with the Rip + Trade card, a choice of PNL, ROI or both, buttons that open X,
 * Telegram and WhatsApp with the image copied to paste into the post, the phone's own share sheet where it takes a file,
 * Copy image and Download.
 */
export function ShareCardButton({
  facts,
  card,
  imageUrl,
  render = renderShareImage,
  site,
}: {
  facts: ShareFacts;
  card: string;
  imageUrl?: string;
  /** Draws the PNG; replaced in tests. */
  render?: Render;
  /** The address the card names; this page's own when absent. */
  site?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<ShareChoice>("both");
  const [image, setImage] = useState<{ blob: Blob; url: string; choice: ShareChoice }>();
  const [copied, setCopied] = useState<Copied>();
  const button = useRef<HTMLButtonElement>(null);
  const nameOf = useCardNames([{ card, name: facts.cardName }]);
  const lines = shareLines({ ...facts, cardName: nameOf(card, facts.cardName) });
  const figures = facts.venue ? shareFigures(facts.venue, choice) : undefined;
  const words = summary(lines, figures);
  const where = site ?? (open ? shareSite() : "");
  const post = {
    text: `${words}${facts.venue?.practice ? " (practice)" : ""} on ${PRODUCT_NAME}`,
    url: where,
  };

  useEffect(() => (image ? () => URL.revokeObjectURL(image.url) : undefined), [image]);

  const paint = async (pick: ShareChoice) => {
    setBusy(true);
    setError(undefined);
    try {
      const picked = facts.venue ? shareFigures(facts.venue, pick) : undefined;
      const blob = await render(lines, { imageUrl, site: site ?? shareSite(), figures: picked });
      setImage({ blob, url: URL.createObjectURL(blob), choice: pick });
      return true;
    } catch {
      setError("We could not make the image. Try again.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const start = async () => {
    setCopied(undefined);
    if (await paint(choice)) setOpen(true);
  };

  const pick = (next: ShareChoice) => {
    setChoice(next);
    void paint(next);
  };

  // Share is disabled while the image is made, so the dialog cannot hand focus back to it by itself.
  const close = () => {
    setOpen(false);
    setImage(undefined);
    requestAnimationFrame(() => button.current?.focus());
  };

  const toPlatform = async (target: ShareTarget) => {
    if (!image) return;
    // the copy starts while this page still has focus; the platform opens in the same tap, before any wait
    const copying = copyPng(image.blob);
    window.open(shareIntent(target, post), "_blank", "noopener");
    setCopied({ by: "platform", ok: await copying });
  };

  const more = async () => {
    if (!image) return;
    try {
      await navigator.share({
        files: [new File([image.blob], fileName(card), { type: "image/png" })],
        title: PRODUCT_NAME,
        text: `${post.text} ${post.url}`,
      });
    } catch {
      // the Player closed the share sheet
    }
  };

  return (
    <>
      <Button ref={button} variant="secondary" onClick={start} pending={busy && !open}>
        Share
      </Button>
      {error && !open ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {open && image
        ? createPortal(
            <Dialog open title="Share your result" onClose={close}>
              <div className="share-card">
                {/* biome-ignore lint/performance/noImgElement: a PNG drawn in this browser, shown before it is saved */}
                <img className="share-preview" src={image.url} alt={words} width={1200} height={630} />
                {facts.venue?.result !== undefined ? (
                  <Segmented label="What the card shows" value={choice} options={CHOICES} onChange={pick} />
                ) : null}
                <div className="share-platforms">
                  {PLATFORMS.map((p) => (
                    <Button
                      key={p.target}
                      variant="secondary"
                      aria-label={p.name}
                      onClick={() => toPlatform(p.target)}
                    >
                      {p.label}
                    </Button>
                  ))}
                  {sharesFiles() ? (
                    <Button variant="secondary" onClick={more}>
                      More
                    </Button>
                  ) : null}
                </div>
                <div className="share-save">
                  <Button
                    variant="secondary"
                    onClick={async () => setCopied({ by: "button", ok: await copyPng(image.blob) })}
                  >
                    {copied?.by === "button" && copied.ok ? "Copied" : "Copy image"}
                  </Button>
                  <a
                    className={buttonClass({ variant: "primary" })}
                    href={image.url}
                    download={fileName(card)}
                  >
                    Download
                  </a>
                </div>
                {copied ? (
                  <p className="rcpt-note" role="status">
                    {copied.ok
                      ? copied.by === "platform"
                        ? "Image copied: paste it into your post."
                        : null
                      : "This browser could not copy the image. Download it, then add it to your post."}
                  </p>
                ) : null}
                {error ? (
                  <p className="error" role="alert">
                    {error}
                  </p>
                ) : null}
              </div>
            </Dialog>,
            document.body,
          )
        : null}
    </>
  );
}
