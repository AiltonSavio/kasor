import { address } from "@solana/kit";
import { formatTimeLeft } from "./borrow";
import { type BulkBuyback, parseBulkAvailable } from "./cards";
import type { Reveal } from "./flow";
import type { OpenLoan } from "./loans";
import { type CardInfo, fetchCardInfo } from "./useYours";

const KEY = (card: string) => `card-margin:reveal:${card}`;

type Stored = {
  name: string;
  imageUrl?: string;
  buyback: string;
  endsAt?: number;
  insuredValue?: number;
  rarity?: string;
};

const PACK_OF = (card: string) => `card-margin:pack-of:${card}`;

/** The pack a Card was ripped from, kept in this browser so its screen can say where the pull sits in that pack. */
export function packOf(card: string): string | undefined {
  try {
    return localStorage.getItem(PACK_OF(card)) ?? undefined;
  } catch {
    return undefined;
  }
}

/** After a rip the Reveal's data is kept for the Card's own screen, so it opens at once with its image and price. */
export function stashReveal(reveal: Reveal): void {
  try {
    const s: Stored = {
      name: reveal.card.name,
      imageUrl: reveal.card.imageUrl,
      buyback: reveal.buyback.toString(),
      endsAt: reveal.buybackEndsAt?.getTime(),
      insuredValue: reveal.card.insuredValue,
      rarity: reveal.card.rarity,
    };
    sessionStorage.setItem(KEY(reveal.card.address), JSON.stringify(s));
    if (reveal.packType) localStorage.setItem(PACK_OF(reveal.card.address), reveal.packType);
  } catch {
    // storage can be blocked
  }
}

export function stashedReveal(card: string): Reveal | undefined {
  try {
    const raw = sessionStorage.getItem(KEY(card));
    if (!raw) return undefined;
    const s = JSON.parse(raw) as Stored;
    return {
      packType: "",
      buyback: BigInt(s.buyback),
      buybackEndsAt: s.endsAt ? new Date(s.endsAt) : undefined,
      card: {
        address: card,
        name: s.name,
        imageUrl: s.imageUrl,
        insuredValue: s.insuredValue,
        rarity: s.rarity,
      },
    };
  } catch {
    return undefined;
  }
}

/** The Buyback Price and window end of a Card from Collector Crypt, or undefined when it has no buyback. */
export async function fetchBuyback(card: string): Promise<BulkBuyback | undefined> {
  const res = await fetch("/api/cc/buyback/available/bulk", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ nftAddresses: [card] }),
  });
  return parseBulkAvailable(res.status, await res.json().catch(() => ({}))).get(card);
}

export async function loadCardInfo(card: string): Promise<CardInfo> {
  return fetchCardInfo(address(card));
}

/** "29d 23h left" for the end of a Buyback Window, "Passed" after it, nothing when the end is not known. */
export function windowLeft(endsAt: Date | undefined, now: Date): string | undefined {
  if (!endsAt) return undefined;
  return formatTimeLeft(BigInt(Math.floor((endsAt.getTime() - now.getTime()) / 1000)));
}

/**
 * Whether the Card is the viewer's to sell or borrow against. With no wallet nothing is anyone's: an owner that could not
 * be read is undefined too, and two undefineds must not make a stranger's Card look like the viewer's. A Card of a kind we
 * cannot read has no owner here: the Reveal kept after the rip says it is the Player's.
 */
export function isMine(input: {
  loan: Pick<OpenLoan, "player"> | undefined;
  info: Pick<CardInfo, "standard" | "owner">;
  stashed: boolean;
  viewer: string | undefined;
}): boolean {
  const { loan, info, stashed, viewer } = input;
  if (viewer === undefined) return false;
  if (loan) return loan.player === viewer;
  return info.standard !== "unsupported" ? info.owner === viewer : stashed;
}
