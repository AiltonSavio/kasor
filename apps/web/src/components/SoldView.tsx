import Link from "next/link";
import { formatUsdc } from "@/lib/money";
import type { Receipt } from "@/lib/receipts";
import { CARDS } from "@/lib/routes";
import { Badge } from "./Badge";
import { CardImage } from "./CardImage";
import { ExplorerLink } from "./ExplorerLink";
import { Stage } from "./Stage";

/** A Card that was sold back: what the Player received. */
export function SoldView({
  name,
  imageUrl,
  refund,
  receipt,
}: {
  name: string;
  imageUrl?: string;
  refund: bigint;
  receipt?: Receipt;
}) {
  const received = formatUsdc(refund);
  return (
    <main className="screen">
      <Stage badge={<Badge label="Sold for" amount={received} />}>
        <CardImage url={imageUrl} name={name} dim />
      </Stage>
      <div className="below center">
        <h1 className="title">Card sold</h1>
        <p className="subtitle">
          You receive {received}{" "}
          <ExplorerLink signature={receipt?.signature} network={receipt?.network ?? "devnet"} what="sale" />
        </p>
      </div>
      <div className="actions">
        <Link className="btn primary" href={CARDS}>
          Done
        </Link>
      </div>
    </main>
  );
}
