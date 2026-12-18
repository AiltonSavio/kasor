import Link from "next/link";
import { soldWords } from "@/lib/checkout/soldSale";
import { NETWORK } from "@/lib/config";
import { type SoldRecord, saleOfRecord } from "@/lib/history";
import { soldDollars } from "@/lib/money";
import { cardPath } from "@/lib/routes";
import type { ShelfToken, ShelfTokens } from "@/lib/yoursShelves";
import { ExplorerLink } from "./ExplorerLink";
import { GlowSlab } from "./GlowSlab";
import { Pill } from "./Pill";
import { ReceivedAmount } from "./ReceivedAmount";

const logoOf = (read: ShelfToken | undefined) => (read?.image ? { image: read.image } : {});

export function SoldRow({ row: r, tokens = {} }: { row: SoldRecord; tokens?: ShelfTokens }) {
  const received = r.refund === undefined ? undefined : soldDollars(BigInt(r.refund));
  const sale = saleOfRecord(r);
  const words = sale && soldWords(sale);
  // The logo as Your Cards reads it now, else as the sale kept it.
  const token = sale?.token && { ...sale.token, ...logoOf(tokens[sale.token.mint]) };
  return (
    <li className="yours-row yours-sold">
      <GlowSlab card={r.card} url={r.imageUrl} name={r.name} className="yours-thumb" />
      <span className="yours-text">
        <Link className="yours-name yours-stretch" href={cardPath(r.card)} title={r.name}>
          {r.name}
        </Link>
        {words ? (
          <>
            {words.headline ? (
              <span className="yours-sub yours-got">
                Received <ReceivedAmount received={words.headline} token={token} />
              </span>
            ) : null}
            {words.under ? <span className="muted yours-sub">{words.under}</span> : null}
          </>
        ) : (
          <span className="muted yours-sub">
            {received === undefined
              ? "Payout amount unavailable"
              : r.price !== undefined
                ? `Sold for ${soldDollars(BigInt(r.price))}, you received ${received}`
                : `Sold for ${received}`}
          </span>
        )}
      </span>
      <span className="yours-tag">
        <Pill>Sold</Pill>
      </span>
      <span className="yours-result">
        {received && !words && <span className="yours-pnl tone-flat">{received}</span>}
        <ExplorerLink
          signature={r.signature}
          network={NETWORK === "mainnet" ? "mainnet" : "devnet"}
          what="sale"
        />
      </span>
    </li>
  );
}
