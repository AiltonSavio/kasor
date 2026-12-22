"use client";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { tokenPacksName } from "@/lib/brand";
import { packOf, stashedReveal } from "@/lib/cardData";
import { displayName, titleSize } from "@/lib/cardName";
import type { CardPull } from "@/lib/checkout/session";
import { type SoldSale, type SoldToken, soldWords } from "@/lib/checkout/soldSale";
import { NETWORK } from "@/lib/config";
import { cardDataRead } from "@/lib/data/cards";
import { packListRead } from "@/lib/data/packs";
import { explorerTxUrl } from "@/lib/explorer";
import { formatCents, soldUsdc } from "@/lib/money";
import { rippedFrom } from "@/lib/packSelection";
import { cardRarity, tierStyle } from "@/lib/rarity";
import { HOME, mintPath } from "@/lib/routes";
import { BackToCards } from "./BackToCards";
import { Button } from "./Button";
import { GlowSlab } from "./GlowSlab";
import { ReceivedAmount } from "./ReceivedAmount";
import { Treasury } from "./Treasury";
import { SwapPanel, type SwapStep } from "./tokens/CardCheckout";

/**
 * A sold Card's screen: the Card's own stage marked sold, the token page it was bought on, what she received, and one
 * next step (rip another Pack there). A swap still to approve stands in for the next step until she decides.
 */
export function SoldCard({
  card,
  name,
  imageUrl,
  sale,
  received,
  signature,
  token: shown,
  swap,
  pull,
  children,
}: {
  card: string;
  name: string;
  imageUrl?: string;
  /** Sold through its token checkout: what she got. */
  sale?: SoldSale;
  /** Any other sale: the USDC it paid, when read. */
  received?: bigint;
  signature?: string;
  /** The token page it was bought on, with its mark, when read. */
  token?: SoldToken;
  swap?: SwapStep;
  /** The Pack it came from, as its checkout's record has it. */
  pull?: CardPull;
  children?: React.ReactNode;
}) {
  const details = useQuery(cardDataRead(card)).data ?? undefined;
  const title = displayName(name, details?.fullName);
  const grade = details?.facts.find((f) => f.label === "Grade")?.value;
  const rip = pull ?? stashedReveal(card)?.card;
  // The vault's own label is enough; only a pull without one is placed by its Pack.
  const packs = useQuery({ ...packListRead(), enabled: rip !== undefined && !rip.rarity }).data;
  const tier = rip && cardRarity(rip, packs && rippedFrom(packs, pull?.pack ?? packOf(card)))?.tier;
  const token: SoldToken | undefined = shown ?? sale?.token;
  const network = NETWORK === "mainnet" ? "mainnet" : "devnet";
  const words = sale
    ? soldWords(sale)
    : received !== undefined
      ? { headline: { usdc: soldUsdc(received) } }
      : undefined;
  const saleLink = explorerTxUrl(sale?.saleSignature ?? signature ?? "", network);
  const swapLink =
    sale?.got.kind === "token" && sale.got.signature ? explorerTxUrl(sale.got.signature, network) : undefined;
  const swapOn = swap && sale?.got.kind === "swap-offered";

  return (
    <main className="card-page inspection owned-page sold-page">
      <div className="card-page-grid card-lit" style={tier && tierStyle(tier)}>
        <div className="owned-side">
          <Treasury className="card-page-slab" data-card={card}>
            <BackToCards />
            <div className="sold-stage">
              <GlowSlab
                card={card}
                url={imageUrl}
                name={title}
                ribbonFrom={token ? { destination: token.mint } : { card }}
              />
              <span className="sold-seal" aria-hidden="true">
                {token?.image ? (
                  // biome-ignore lint/performance/noImgElement: a token's logo comes from any host
                  <img className="sold-seal-mark" src={token.image} alt="" />
                ) : null}
                <span className="sold-seal-word">Sold</span>
              </span>
            </div>
          </Treasury>
          <div className="owned-head">
            <h1 tabIndex={-1} className={`card-title title-${titleSize(title)}`} title={title}>
              {title}
            </h1>
            {grade ? <p className="owned-grade">{grade}</p> : null}
          </div>
        </div>

        <div className="card-page-body owned-body">
          {token ? (
            <Link className="owned-origin" href={mintPath(token.mint)}>
              {token.image ? (
                // biome-ignore lint/performance/noImgElement: a CoinGecko picture from an allowed host, shown small
                <img className="owned-origin-mark" src={token.image} alt="" width={32} height={32} />
              ) : (
                <span className="owned-origin-mark" aria-hidden="true" />
              )}
              <span className="owned-origin-name">{tokenPacksName(token)}</span>
              {sale?.packPaid !== undefined ? (
                <span className="sold-pack-paid">{formatCents(sale.packPaid)}</span>
              ) : null}
              <span className="owned-origin-go" aria-hidden="true">
                {"›"}
              </span>
            </Link>
          ) : null}

          <section className="sold-sale" aria-label={words && !words.headline ? "Swap" : "What you received"}>
            <div className="sold-sale-head">
              <span className="sold-label">{words && !words.headline ? "Swap" : "Received"}</span>
              <span className="sold-links">
                {saleLink ? (
                  <a href={saleLink} target="_blank" rel="noopener noreferrer">
                    Sale <span aria-hidden="true">{"↗"}</span>
                  </a>
                ) : null}
                {swapLink ? (
                  <a href={swapLink} target="_blank" rel="noopener noreferrer">
                    Swap <span aria-hidden="true">{"↗"}</span>
                  </a>
                ) : null}
              </span>
            </div>
            {words?.headline ? (
              <p className="sold-got">
                <ReceivedAmount received={words.headline} token={token} />
              </p>
            ) : !words ? (
              <p className="sold-got">Payout unavailable</p>
            ) : null}
            {words?.under ? (
              <p className="sold-from" aria-live="polite">
                {words.under}
              </p>
            ) : null}
          </section>

          {swapOn ? (
            <SwapPanel step={swap} />
          ) : (
            <Button variant="primary" href={token ? mintPath(token.mint) : HOME} className="sold-next">
              Rip another Pack
            </Button>
          )}
          {children}
        </div>
      </div>
    </main>
  );
}
