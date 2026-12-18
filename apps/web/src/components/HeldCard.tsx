import type { Reveal } from "@/lib/flow";
import { formatUsdc } from "@/lib/money";
import { Button } from "./Button";
import { BuybackTerms } from "./BuybackTerms";
import { CardZoom } from "./CardZoom";
import { GlowSlab } from "./GlowSlab";
import { InPlace } from "./InPlace";
import { PinnedBar } from "./PinnedBar";
import { ToastOf } from "./Toasts";
import { Treasury } from "./Treasury";
import { useBuybackExpiry } from "./useBuybackExpiry";

export const HELD_TITLE = "Your Card is held";
export const HELD_LINE = "Nothing is borrowed yet, so you owe nothing.";

/**
 * A deposited Card with nothing drawn, where a Borrow session stopped after the Deposit. On screen it is "held".
 * Without `onBorrow` (nothing to borrow for where the visitor is) it can only be taken back, and `message` says why.
 */
export function HeldCard({
  reveal,
  busy,
  refusal,
  reason,
  onBorrow,
  onTakeBack,
}: {
  reveal: Reveal;
  busy: boolean;
  /** What just went wrong with Borrow or Take it back. */
  refusal?: string;
  /** Why Borrow is not offered on this Card. */
  reason?: string;
  onBorrow?: () => void;
  onTakeBack: () => void;
}) {
  const { end, expired } = useBuybackExpiry(reveal.buybackEndsAt);
  const picture = { card: reveal.card.address, url: reveal.card.imageUrl, name: reveal.card.name };
  return (
    <main className="card-page held-inspection">
      <div className="card-page-grid">
        <Treasury className="card-page-slab">
          <CardZoom inspect {...picture}>
            <GlowSlab {...picture} ribbonFrom={{ card: picture.card }} />
          </CardZoom>
        </Treasury>
        <div className="card-page-body">
          <div className="held-intro">
            <h1>{HELD_TITLE}</h1>
            <strong>{picture.name}</strong>
            <p className="subtitle">
              {HELD_LINE}{" "}
              {onBorrow && !expired
                ? "Borrow against it now, or take it back to your wallet."
                : "Take it back to your wallet."}
            </p>
          </div>
          <BuybackTerms price={formatUsdc(reveal.buyback)} end={end} />
          <PinnedBar className="action-bar">
            <ToastOf words={refusal} />
            {reason && !refusal ? <InPlace because="disabled">{reason}</InPlace> : null}
            {onBorrow && !expired ? (
              <Button variant="primary" disabled={busy} onClick={onBorrow}>
                Borrow against it
              </Button>
            ) : null}
            <Button pending={busy} pendingLabel="Taking it back" onClick={onTakeBack}>
              Take it back
            </Button>
          </PinnedBar>
        </div>
      </div>
    </main>
  );
}
