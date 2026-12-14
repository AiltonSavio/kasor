import type { ReactNode } from "react";
import { NETWORK } from "@/lib/config";
import { formatCents, formatExact } from "@/lib/money";
import type { Receipt } from "@/lib/receipts";
import { CARDS } from "@/lib/routes";
import { saleSplit, saleSplitText } from "@/lib/saleSplit";
import { WALLET_TRANSFER_TAG } from "@/lib/simulated";
import { ClosedReceipt, DoneButton, type ReceiptTail, type Row } from "./Receipt";

const CENT = 10_000n;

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
  tail?: ReceiptTail;
  how?: string;
  children?: ReactNode;
  done?: string;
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
