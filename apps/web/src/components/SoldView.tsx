import type { ReactNode } from "react";
import { NETWORK } from "@/lib/config";
import { formatCents, formatExact } from "@/lib/money";
import type { Receipt } from "@/lib/receipts";
import { CARDS } from "@/lib/routes";
import { saleSplit, saleSplitText } from "@/lib/saleSplit";
import { WALLET_TRANSFER_TAG } from "@/lib/simulated";
import { ClosedReceipt, DoneButton, type ReceiptTail, type Row } from "./Receipt";

const CENT = 10_000n;

/**
 * A Card that was sold: the caption under the slab gives the sale price, and the panel says where that money went (the Loan it repaid,
 * if there was one, and what the Player received). `price` is absent for a direct Sell, when the Player received all of it. The
 * three rows are whole cents that add up, and under the last one the exact amount that reached the wallet is given, so it can be
 * checked against the explorer.
 */
export function SoldView({
  card,
  name,
  imageUrl,
  price,
  received,
  receipt,
  tail,
  how,
  children,
  done = CARDS,
  share,
}: {
  card: string;
  name: string;
  imageUrl?: string;
  price?: bigint;
  received: bigint | undefined;
  receipt?: Receipt;
  /** The closed trade or bet, inside the panel. */
  tail?: ReceiptTail;
  /** Who sold the Card, when the screen knows. */
  how?: string;
  /** What else the screen says under the panel. */
  children?: ReactNode;
  /** Where Done goes. */
  done?: string;
  /** Share, beside Done, when the sale closed a Loan. */
  share?: ReactNode;
}) {
  const split = received === undefined ? undefined : saleSplit({ price, received });
  return (
    <ClosedReceipt
      card={card}
      name={name}
      imageUrl={imageUrl}
      title="Card sold"
      sold
      soldFor={split && saleSplitText(split).price}
      rows={
        received === undefined
          ? [{ label: "Payout amount", value: "Unavailable" }]
          : saleRows({ price, received, exact: true })
      }
      signature={receipt?.signature}
      network={receipt?.network ?? (NETWORK === "mainnet" ? "mainnet" : "devnet")}
      what="sale"
      how={how}
      tail={tail}
      actions={
        <>
          <DoneButton href={done} />
          {share}
        </>
      }
    >
      {children}
    </ClosedReceipt>
  );
}

/**
 * The split of a sale as the rows of a receipt: what the Card sold for, the Loan repaid out of it (its fee included) and what was
 * left for the Player, the bottom line. A direct Sell has no Loan and shows the one row. `receivedLabel` names where the Player's
 * part went when it is not the wallet (Collect, after the Bot's sale). `exact` is the figure that reached the wallet, to check
 * against the explorer.
 */
export function saleRows({
  price,
  received,
  receivedLabel = "Paid to you",
  exact,
}: {
  price?: bigint;
  received: bigint;
  receivedLabel?: string;
  exact?: boolean;
}): Row[] {
  const split = saleSplit({ price, received });
  const whole = (x: bigint) => (x / CENT) * CENT;
  const priceShown = whole(split.price);
  const receivedShown = whole(split.received);
  const rows: Row[] = [];
  if (split.repaid > 0n) {
    rows.push({ label: "Sold for", value: formatCents(priceShown) });
    rows.push({ label: "Loan repaid", value: `−${formatCents(priceShown - receivedShown)}` });
  }
  rows.push({
    label: receivedLabel,
    value: formatCents(receivedShown),
    strong: true,
    detail:
      exact && split.received > 0n ? `${WALLET_TRANSFER_TAG} · ${formatExact(split.received)}` : undefined,
  });
  return rows;
}
