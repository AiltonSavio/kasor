import type { Reveal } from "@/lib/flow";
import { formatUsdc } from "@/lib/money";
import type { Pack } from "@/lib/packs";
import { cardRarity, tierStyle } from "@/lib/rarity";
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
 * Without `onBorrow` (nothing to borrow for where the visitor is) it can only be taken back, and `reason` says why.
 */
export function HeldCard({
  reveal,
  pack,
  busy,
  refusal,
  reason,
  onBorrow,
  onTakeBack,
}: {
  reveal: Reveal;
  /** The Pack it came from, for its rarity when the vault gave no label. */
  pack?: Pack;
  busy: boolean;
  /** What just went wrong with Borrow or Take it back. */
  refusal?: string;
  /** Why Borrow is not offered on this Card. */
  reason?: string;
  onBorrow?: () => void;
  onTakeBack: () => void;
}) {
  const { end, expired } = useBuybackExpiry(reveal.buybackEndsAt);
  const rarity = cardRarity(reveal.card, pack);
  const picture = { card: reveal.card.address, url: reveal.card.imageUrl, name: reveal.card.name };
  return (
    <main className="card-page held-inspection">
      <div className="card-page-grid card-lit" style={rarity?.tier && tierStyle(rarity.tier)}>
        <Treasury className="card-page-slab">
          <CardZoom inspect {...picture}>
            <GlowSlab {...picture} ribbonFrom={{ card: picture.card }} />
          </CardZoom>
        </Treasury>
        <div className="card-page-body">
          <div className="held-intro">
            <p className="held-state">{[rarity?.label, HELD_TITLE].filter(Boolean).join(" · ")}</p>
            <h1>{picture.name}</h1>
            <p className="subtitle">{HELD_LINE}</p>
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
