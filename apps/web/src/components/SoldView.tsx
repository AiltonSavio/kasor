import type { ReactNode } from "react";
import { NETWORK } from "@/lib/config";
import { formatExact } from "@/lib/money";
import type { Receipt } from "@/lib/receipts";
import { CARDS } from "@/lib/routes";
import { saleSplit, saleSplitText } from "@/lib/saleSplit";
import { WALLET_TRANSFER_TAG } from "@/lib/simulated";
import { Badge } from "./Badge";
import { Button } from "./Button";
import { CardImage } from "./CardImage";
import { ExplorerLink } from "./ExplorerLink";
import { Stage } from "./Stage";

/**
 * A Card that was sold: the badge says the price it sold for, and the lines under the title say where that money went (the
 * Loan it repaid, if there was one, and what the Player received). `price` is absent for a direct Sell, when the Player
 * received all of it. The three lines are whole cents that add up, and under them the exact amount that reached the wallet
 * is given with a tag that it was paid, so it can be checked against the explorer and is never confused with a simulated
 * result named below it.
 */
export function SoldView({
  card,
  name,
  imageUrl,
  price,
  received,
  receipt,
  children,
  done = CARDS,
}: {
  card: string;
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
  const text = saleSplitText(split);
  const link = (
    <ExplorerLink
      signature={receipt?.signature}
      network={receipt?.network ?? (NETWORK === "mainnet" ? "mainnet" : "devnet")}
      what="sale"
    />
  );
  return (
    <main className="screen">
      <Stage back badge={<Badge label="Sold for" amount={text.price} />}>
        <CardImage card={card} url={imageUrl} name={name} dim />
      </Stage>
      <div className="below center">
        <h1 className="title">Card sold</h1>
        <SaleSplitList price={price} received={received} link={link} />
        {split.received > 0n ? (
          <p className="paid-line">
            <span className="paid-tag">{WALLET_TRANSFER_TAG}</span>
            <span className="confirm-exact">{formatExact(split.received)}</span>
          </p>
        ) : null}
        {children}
      </div>
      <div className="actions">
        <Button variant="primary" href={done}>
          Done
        </Button>
      </div>
    </main>
  );
}

/**
 * The split of a sale, as every screen with a sale states it: what the Card sold for, the Loan repaid out of it (its fee
 * included) and what was left for the Player. A direct Sell has no Loan and shows the one line. `receivedLabel` names where
 * the Player's part went when it is not the wallet (Collect, after the Bot's sale).
 */
export function SaleSplitList({
  price,
  received,
  receivedLabel = "You received",
  link,
}: {
  price?: bigint;
  received: bigint;
  receivedLabel?: string;
  /** The sale's explorer link, next to the price (or the one line). */
  link?: ReactNode;
}) {
  const split = saleSplit({ price, received });
  const text = saleSplitText(split);
  return (
    <dl className="sale-split">
      {split.repaid > 0n ? (
        <>
          <div>
            <dt>Sold for</dt>
            <dd>
              {text.price}
              {link}
            </dd>
          </div>
          <div>
            <dt>Loan repaid</dt>
            <dd>{`−${text.repaid}`}</dd>
          </div>
        </>
      ) : null}
      <div className="sale-received">
        <dt>{receivedLabel}</dt>
        <dd>
          {text.received}
          {split.repaid > 0n ? null : link}
        </dd>
      </div>
    </dl>
  );
}
