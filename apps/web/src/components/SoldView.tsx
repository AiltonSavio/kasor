import Link from "next/link";
import type { ReactNode } from "react";
import { NETWORK } from "@/lib/config";
import { formatUsdc } from "@/lib/money";
import type { Receipt } from "@/lib/receipts";
import { CARDS } from "@/lib/routes";
import { saleSplit } from "@/lib/saleSplit";
import { Badge } from "./Badge";
import { CardImage } from "./CardImage";
import { ExplorerLink } from "./ExplorerLink";
import { Stage } from "./Stage";

/**
 * A Card that was sold: the badge says the price it sold for, and the lines under the title say where that money went (the
 * Loan it repaid, if there was one, and what the Player received). `price` is absent for a direct Sell, when the Player
 * received all of it.
 */
export function SoldView({
  name,
  imageUrl,
  price,
  received,
  receipt,
  children,
  done = CARDS,
}: {
  name: string;
  imageUrl?: string;
  price?: bigint;
  received: bigint;
  receipt?: Receipt;
  /** What else the screen says under the split, such as the closed trade's steps. */
  children?: ReactNode;
  /** Where Done goes. */
  done?: string;
}) {
  const split = saleSplit({ price, received });
  const link = (
    <ExplorerLink
      signature={receipt?.signature}
      network={receipt?.network ?? (NETWORK === "mainnet" ? "mainnet" : "devnet")}
      what="sale"
    />
  );
  return (
    <main className="screen">
      <Stage back badge={<Badge label="Sold for" amount={formatUsdc(split.price)} />}>
        <CardImage url={imageUrl} name={name} dim />
      </Stage>
      <div className="below center">
        <h1 className="title">Card sold</h1>
        <dl className="sale-split">
          {split.repaid > 0n ? (
            <>
              <div>
                <dt>Sold for</dt>
                <dd>
                  {formatUsdc(split.price)}
                  {link}
                </dd>
              </div>
              <div>
                <dt>Loan repaid</dt>
                <dd>{`−${formatUsdc(split.repaid)}`}</dd>
              </div>
            </>
          ) : null}
          <div className="sale-received">
            <dt>You received</dt>
            <dd>
              {formatUsdc(split.received)}
              {split.repaid > 0n ? null : link}
            </dd>
          </div>
        </dl>
        {children}
      </div>
      <div className="actions">
        <Link className="btn primary" href={done}>
          Done
        </Link>
      </div>
    </main>
  );
}
