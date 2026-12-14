import type { ReactNode } from "react";
import { worthLine } from "@/lib/checkout/sellFor";
import type { SoldSale } from "@/lib/checkout/soldSale";
import { NETWORK } from "@/lib/config";
import { formatCents, formatExact } from "@/lib/money";
import type { Receipt } from "@/lib/receipts";
import { CARDS, tokenPath } from "@/lib/routes";
import { saleSplit, saleSplitText } from "@/lib/saleSplit";
import { WALLET_TRANSFER_TAG } from "@/lib/simulated";
import { Button } from "./Button";
import { ClosedReceipt, DoneButton, type ReceiptTail, type Row } from "./Receipt";
import { exactToken, usdc } from "./tokens/TokenCheckoutView";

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
  sale,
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
  /** Sold through its token checkout: what she got, in which token, and where she rips next. */
  sale?: SoldSale;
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
          {sale?.token ? (
            <Button variant="primary" href={tokenPath(sale.token.mint)} className="sold-next">
              Rip another {sale.token.symbol} Pack
            </Button>
          ) : null}
          <DoneButton href={done} secondary={sale?.token !== undefined} />
          {share}
        </>
      }
    >
      {sale ? <SoldSaleFacts sale={sale} /> : null}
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

/** What a sale through its checkout paid and what she got: the token only once it arrived, else what it is worth. */
function SoldSaleFacts({ sale }: { sale: SoldSale }) {
  const symbol = sale.token?.symbol ?? "the token";
  const { got } = sale;
  const headline = got.kind === "token" ? exactToken(got.amount, got.decimals, symbol) : usdc(sale.usdc);
  const under =
    got.kind === "token"
      ? `From ${usdc(sale.usdc)}`
      : got.kind === "worth"
        ? worthLine(got.about, symbol)
        : got.kind === "usdc-left"
          ? `The swap into ${symbol} did not go through. You keep the USDC.`
          : got.kind === "swap-offered"
            ? `The swap into ${symbol} waits for you.`
            : got.kind === "swapping"
              ? `On its way into ${symbol}.`
              : undefined;
  return (
    <section className="sold-sale" aria-label="What you got">
      <p className="sold-got">{headline}</p>
      {under ? <p className="sold-from">{under}</p> : null}
    </section>
  );
}
