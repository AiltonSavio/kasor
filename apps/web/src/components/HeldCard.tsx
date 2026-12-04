import type { Reveal } from "@/lib/flow";
import { formatUsdc } from "@/lib/money";
import { Badge } from "./Badge";
import { Button } from "./Button";
import { CardImage } from "./CardImage";
import { Stage } from "./Stage";

export const HELD_TITLE = "Your Card is held";

/** A Card the program holds with no Loan drawn: the Borrow stopped after the Card was handed over. */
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
  onBorrow: () => void;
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
          Nothing is borrowed yet, so you owe nothing. Borrow against it now, or take it back to your wallet.
        </p>
      </div>
      <div className="actions">
        {message ? (
          <p className="error" role="alert">
            {message}
          </p>
        ) : null}
        <Button variant="primary" disabled={busy} onClick={onBorrow}>
          Borrow against it
        </Button>
        <Button disabled={busy} onClick={onTakeBack}>
          {busy ? "Taking it back" : "Take it back"}
        </Button>
      </div>
    </main>
  );
}
