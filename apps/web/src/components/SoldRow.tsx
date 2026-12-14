import Link from "next/link";
import { soldWords } from "@/lib/checkout/soldSale";
import { NETWORK } from "@/lib/config";
import { type SoldRecord, saleOfRecord } from "@/lib/history";
import { soldDollars } from "@/lib/money";
import { cardPath } from "@/lib/routes";
import { ExplorerLink } from "./ExplorerLink";
import { GlowSlab } from "./GlowSlab";
import { Pill } from "./Pill";

export function SoldRow({ row: r }: { row: SoldRecord }) {
  const received = r.refund === undefined ? undefined : soldDollars(BigInt(r.refund));
  const sale = saleOfRecord(r);
  const words = sale && soldWords(sale);
  return (
    <li className="yours-row yours-sold">
      <GlowSlab card={r.card} url={r.imageUrl} name={r.name} className="yours-thumb" />
      <span className="yours-text">
        <Link className="yours-name yours-stretch" href={cardPath(r.card)} title={r.name}>
          {r.name}
        </Link>
        {words ? (
          <>
            <span className="yours-sub yours-got">Received {words.headline}</span>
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
