import { address } from "@solana/kit";
import { formatTimeLeft } from "./borrow";
import { type CardInfo, fetchCardInfo } from "./cardInfo";
import { type BulkBuyback, parseBulkAvailable } from "./cards";
import type { Reveal } from "./flow";
import type { OpenLoan } from "./loans";

const KEY = (card: string) => `kasor:reveal:${card}`;

type Stored = {
  name: string;
  imageUrl?: string;
  buyback: string;
  endsAt?: number;
  insuredValue?: number;
  rarity?: string;
};

const PACK_OF = (card: string) => `kasor:pack-of:${card}`;

export function packOf(card: string): string | undefined {
  try {
    return localStorage.getItem(PACK_OF(card)) ?? undefined;
  } catch {
    return undefined;
  }
}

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
  } catch {}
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

export function windowLeft(endsAt: Date | undefined, now: Date): string | undefined {
  if (!endsAt) return undefined;
  return formatTimeLeft(BigInt(Math.floor((endsAt.getTime() - now.getTime()) / 1000)));
}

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
