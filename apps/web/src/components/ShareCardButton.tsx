"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { PRODUCT_NAME } from "@/lib/brand";
import { type ShareFacts, type ShareLines, shareLines } from "@/lib/shareCard";
import { renderShareImage, shareSite } from "@/lib/shareImage";
import { useCardNames } from "@/lib/useCardNames";
import { Button, buttonClass } from "./Button";
import { Dialog } from "./Dialog";

type Render = (lines: ShareLines, input: { imageUrl?: string; site: string }) => Promise<Blob>;
type Copy = "idle" | "copied" | "refused";

/** The file name of a shared card: the product and the Card's first characters. */
const fileName = (card: string) => `${PRODUCT_NAME.toLowerCase()}-${card.slice(0, 8)}.png`;

/**
 * Share on a closed Loan's receipt: draws the Rip + Trade card and, on a phone that shares files, opens its share sheet with
 * the PNG; elsewhere shows the image with Download and Copy image.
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
  const [image, setImage] = useState<{ blob: Blob; url: string }>();
  const [copy, setCopy] = useState<Copy>("idle");
  const button = useRef<HTMLButtonElement>(null);
  const nameOf = useCardNames([{ card, name: facts.cardName }]);
  const lines = shareLines({ ...facts, cardName: nameOf(card, facts.cardName) });

  useEffect(() => (image ? () => URL.revokeObjectURL(image.url) : undefined), [image]);

  const share = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const where = site ?? shareSite();
      const blob = await render(lines, { imageUrl, site: where });
      const file = new File([blob], fileName(card), { type: "image/png" });
      const data: ShareData = {
        files: [file],
        title: PRODUCT_NAME,
        text: `${lines.headline} on ${PRODUCT_NAME} ${where}`,
      };
      if (typeof navigator.share === "function" && navigator.canShare?.(data)) {
        try {
          await navigator.share(data);
        } catch (e) {
          // the Player closed the share sheet: nothing to say
          if (!(e instanceof DOMException && e.name === "AbortError")) throw e;
        }
        return;
      }
      setCopy("idle");
      setImage({ blob, url: URL.createObjectURL(blob) });
    } catch {
      setError("We could not make the image. Try again.");
    } finally {
      setBusy(false);
    }
  };

  // Share is disabled while the image is made, so the dialog cannot hand focus back to it by itself.
  const close = () => {
    setImage(undefined);
    requestAnimationFrame(() => button.current?.focus());
  };

  const copyImage = async () => {
    if (!image) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": image.blob })]);
      setCopy("copied");
    } catch {
      setCopy("refused");
    }
  };

  return (
    <>
      <Button ref={button} variant="secondary" onClick={share} pending={busy}>
        Share
      </Button>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {/* in the page's body: inside the receipt's buttons it would take their sticky layout */}
      {image
        ? createPortal(
            <Dialog open title="Share your result" onClose={close}>
              {image ? (
                <div className="share-card">
                  {/* biome-ignore lint/performance/noImgElement: a PNG drawn in this browser, shown before it is saved */}
                  <img
                    className="share-preview"
                    src={image.url}
                    alt={lines.headline}
                    width={1200}
                    height={630}
                  />
                  <div className="actions">
                    <a
                      className={buttonClass({ variant: "primary" })}
                      href={image.url}
                      download={fileName(card)}
                    >
                      Download image
                    </a>
                    <Button variant="secondary" onClick={copyImage}>
                      {copy === "copied" ? "Copied" : "Copy image"}
                    </Button>
                  </div>
                  {copy === "refused" ? (
                    <p className="rcpt-note" role="status">
                      This browser could not copy the image. Download it instead.
                    </p>
                  ) : null}
                </div>
              ) : null}
            </Dialog>,
            document.body,
          )
        : null}
    </>
  );
}
