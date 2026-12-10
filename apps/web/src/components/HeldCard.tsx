import type { Reveal } from "@/lib/flow";
import { formatUsdc } from "@/lib/money";
import { Badge } from "./Badge";
import { Button } from "./Button";
import { CardImage } from "./CardImage";
import { PinnedBar } from "./PinnedBar";
import { Stage } from "./Stage";

export const HELD_TITLE = "Your Card is held";
export const HELD_LINE = "Nothing is borrowed yet, so you owe nothing.";

/**
 * A deposited Card with nothing drawn, where a Borrow session stopped after the Deposit. On screen it is "held".
 * Without `onBorrow` (nothing to borrow for where the visitor is) it can only be taken back, and `message` says why.
 */
export function HeldCard({
  reveal,
  busy,
  message,
  onBorrow,
  onTakeBack,
}: {
  reveal: Reveal;
  busy: boolean;
  message?: string;
  onBorrow?: () => void;
  onTakeBack: () => void;
}) {
  return (
    <main className="screen">
      <Stage badge={<Badge label="Buyback Price" amount={formatUsdc(reveal.buyback)} />}>
        <CardImage card={reveal.card.address} url={reveal.card.imageUrl} name={reveal.card.name} />
      </Stage>
      <div className="below">
        <h1 className="title">{HELD_TITLE}</h1>
        <p className="subtitle">
          {HELD_LINE}{" "}
          {onBorrow
            ? "Borrow against it now, or take it back to your wallet."
            : "Take it back to your wallet."}
        </p>
      </div>
      <PinnedBar className="action-bar">
        {message ? (
          <p className="error" role="alert">
            {message}
          </p>
        ) : null}
        {onBorrow ? (
          <Button variant="primary" disabled={busy} onClick={onBorrow}>
            Borrow against it
          </Button>
        ) : null}
        <Button disabled={busy} onClick={onTakeBack}>
          {busy ? "Taking it back" : "Take it back"}
        </Button>
      </PinnedBar>
    </main>
  );
}
