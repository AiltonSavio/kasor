import type { ReactNode } from "react";
import type { SaleReceipt } from "@/lib/checkout/tokenJourney";
import { NETWORK } from "@/lib/config";
import { explorerTxUrl } from "@/lib/explorer";
import { formatCents, formatExact } from "@/lib/money";
import "./token-checkout.css";

export type SwapTerms = {
  inAmount: bigint;
  outAmount: bigint;
  minOut: bigint;
  impact: number;
  validForSecs?: number;
  feeLamports?: number;
};

/** USDC to the cent without its dollar sign, as "31.00 USDC" reads. */
export const usdc = (units: bigint) =>
  units % 10_000n ? formatExact(units) : `${formatCents(units).slice(1)} USDC`;

/** A wallet approval or receipt must preserve the last base unit, even above Number.MAX_SAFE_INTEGER. */
export function exactToken(units: bigint, decimals: number, symbol: string): string {
  const one = 10n ** BigInt(decimals);
  const whole = (units / one).toLocaleString("en-US");
  const fraction = (units % one).toString().padStart(decimals, "0").replace(/0+$/, "");
  return `${whole}${fraction ? `.${fraction}` : ""} ${symbol}`;
}

/** One line of a receipt; `link` is its transaction, `null` when the purchase names none yet. */
type Row = { label: string; value: ReactNode; strong?: boolean; link?: string | null };

export function Rows({ rows }: { rows: Row[] }) {
  return (
    <dl className="tc-rows">
      {rows.map((row) => {
        const url = row.link ? explorerTxUrl(row.link, NETWORK) : undefined;
        return (
          <div key={row.label} data-strong={row.strong || undefined}>
            <dt>{row.label}</dt>
            <dd>
              {row.value}
              {row.link === undefined ? null : url ? (
                <a
                  className="tc-view"
                  aria-label={`View ${row.label} on Solana Explorer`}
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  View
                </a>
              ) : (
                <span className="tc-view" />
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

function paymentRows({ paid }: Pick<SaleReceipt, "paid">): Row[] {
  return paid ? [{ label: "Pack paid", value: formatCents(paid.amount), link: paid.signature }] : [];
}

export function saleRows(receipt: SaleReceipt): Row[] {
  return [
    ...paymentRows(receipt),
    { label: "Card sold", value: usdc(receipt.sale), link: receipt.saleSignature },
  ];
}

/** One swap's terms before she approves it: what goes in, about and at least what comes out, and for how long. */
export function SwapQuote({
  quote: q,
  symbol,
  decimals,
  untitled,
}: {
  quote: SwapTerms;
  symbol: string;
  decimals: number;
  /** Drawn under a heading that already names the swap. */
  untitled?: boolean;
}) {
  const out = (units: bigint) => exactToken(units, decimals, symbol);
  return (
    <section className="tc-box" aria-label={`Swap into ${symbol}`}>
      {untitled ? null : <h2 className="tc-box-title">Swap into {symbol}</h2>}
      <Rows
        rows={[
          { label: "You swap", value: usdc(q.inAmount) },
          { label: "You get about", value: out(q.outAmount) },
          { label: "At least", value: out(q.minOut) },
          { label: "Price impact", value: `${(q.impact * 100).toFixed(1)}%` },
          ...(q.feeLamports === undefined
            ? []
            : [
                { label: "Network fee", value: `${q.feeLamports / 1e9} SOL` },
                { label: "Jupiter route fees", value: "Included" },
              ]),
          ...(q.validForSecs === undefined
            ? []
            : [{ label: "Quote valid", value: `about ${q.validForSecs} s` }]),
        ]}
      />
    </section>
  );
}
