import Link from "next/link";
import { NETWORK } from "@/lib/config";
import type { SoldRecord } from "@/lib/history";
import { formatUsdc } from "@/lib/money";
import { cardPath } from "@/lib/routes";
import { ExplorerLink } from "./ExplorerLink";
import { GlowSlab } from "./GlowSlab";
import { Pill } from "./Pill";

export function SoldRow({ row: r }: { row: SoldRecord }) {
  const received = r.refund === undefined ? undefined : formatUsdc(BigInt(r.refund));
  return (
    <li className="yours-row yours-sold">
      <GlowSlab card={r.card} url={r.imageUrl} name={r.name} className="yours-thumb" />
      <span className="yours-text">
        <Link className="yours-name yours-stretch" href={cardPath(r.card)} title={r.name}>
          {r.name}
        </Link>
        <span className="muted yours-sub">
          {received === undefined
            ? "Payout amount unavailable"
            : r.price !== undefined
              ? `Sold for ${formatUsdc(BigInt(r.price))}, you received ${received}`
              : `Sold for ${received}`}
        </span>
      </span>
      <span className="yours-tag">
        <Pill>Sold</Pill>
      </span>
      <span className="yours-result">
        {received && <span className="yours-pnl tone-flat">{received}</span>}
        <ExplorerLink
          signature={r.signature}
          network={NETWORK === "mainnet" ? "mainnet" : "devnet"}
          what="sale"
        />
      </span>
    </li>
  );
}
