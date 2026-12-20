"use client";

import { address } from "@solana/kit";
import {
  keepPreviousData,
  type QueryClient,
  queryOptions,
  skipToken,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { fetchBuyback, fetchBuybacks } from "../cardData";
import { fetchCardData } from "../cardDataClient";
import { type CardInfo, chainCardReaders, fetchCardInfo, findCardPicture } from "../cardInfo";
import { type BulkBuyback, fetchOwnedCards, type OwnedCard, ownedCardReaders, selectHeld } from "../cards";
import type { Reveal } from "../flow";
import { fetchLoanForCard, fetchPlayerLoans, type OpenLoan } from "../loans";
import { fetchSalesOnChain } from "../soldOnChain";
import { SHOWN_FOR, walletRead } from "./client";
import { readShowsSavedCopy } from "./savedVisit";

export type LoanItem = { loan: OpenLoan; card: CardInfo; buyback: BulkBuyback | undefined };
/** A wallet's Cards: those with a Loan, and those in the wallet that Collector Crypt buys back. */
export type Yours = { loans: LoanItem[]; held: Reveal[] };

export const loansRead = (owner: string | undefined) =>
  queryOptions({
    queryKey: walletRead(owner ?? "", "loans"),
    queryFn: owner ? () => fetchPlayerLoans(address(owner)) : skipToken,
    staleTime: SHOWN_FOR.yours,
  });

export const ownedCardsRead = (owner: string | undefined) =>
  queryOptions({
    queryKey: walletRead(owner ?? "", "owned"),
    queryFn: owner ? () => fetchOwnedCards(address(owner), ownedCardReaders()) : skipToken,
    staleTime: SHOWN_FOR.yours,
  });

/** One Card's Buyback Price; none when Collector Crypt does not answer for it. */
export const buybackRead = (card: string) =>
  queryOptions({
    queryKey: ["card", card, "buyback"],
    queryFn: async () => (await fetchBuyback(card)) ?? null,
    staleTime: SHOWN_FOR.buyback,
  });

/**
 * The Buyback Price a rip read, shown on the Card's screen at once. Kept as already old: the Card's screen reads it again
 * through Kasor's server, whose answer also says whether selling is paused (`BulkBuyback.paused`).
 */
export function keepRevealPrice(
  client: QueryClient,
  reveal: { card: { address: string }; buyback: bigint; buybackEndsAt: Date | undefined },
): void {
  const priced: BulkBuyback = { available: true, price: reveal.buyback, expiresAt: reveal.buybackEndsAt };
  client.setQueryData(buybackRead(reveal.card.address).queryKey, priced, { updatedAt: 0 });
}

/** Selling this Card is paused: the server marked its price as more than the buyback's allowance can pay now. */
export function useSalePaused(card: string): boolean {
  // The Card's screen reads the price itself; this only looks at what it read.
  const offer = useQuery({ ...buybackRead(card), enabled: false }).data;
  return offer?.available === true && offer.paused === true;
}

/** Several Cards' Buyback Prices in one request. Each is also kept under its Card, for that Card's own screen. */
export const buybacksRead = (cards: readonly string[]) =>
  queryOptions({
    queryKey: ["buybacks", ...cards],
    queryFn: async ({ client }) => {
      const offers = await fetchBuybacks(cards);
      for (const card of cards) client.setQueryData(buybackRead(card).queryKey, offers.get(card) ?? null);
      return offers;
    },
    enabled: cards.length > 0,
    staleTime: SHOWN_FOR.buyback,
  });

/** A Card's record: its standard, name, picture and owner. The viewer decides how a pNFT's holder is found. */
export const cardInfoRead = (card: string, viewer?: string) =>
  queryOptions({
    queryKey: ["card", card, "info", viewer ?? ""],
    queryFn: () => fetchCardInfo(address(card), viewer ? address(viewer) : undefined),
    staleTime: SHOWN_FOR.cardRecord,
  });

/** The picture of a Card in the wallet, from its metadata. */
export const cardPictureRead = (card: Pick<OwnedCard, "address" | "uri">) =>
  queryOptions({
    queryKey: ["card", card.address, "picture"],
    queryFn: async () => (await findCardPicture(card.address, card.uri, chainCardReaders)) ?? null,
    staleTime: SHOWN_FOR.cardRecord,
  });

/** A Card's record from Collector Crypt: its full name, grade and facts. None when Collector Crypt has no record of it;
 * a record that could not be read fails, so the facts already on screen stay. */
export const cardDataRead = (card: string) =>
  queryOptions({
    queryKey: ["card", card, "data"],
    queryFn: async () => (await fetchCardData(card)) ?? null,
    staleTime: SHOWN_FOR.cardRecord,
  });

/** The Loan on a Card, if it has one. */
export const cardLoanRead = (card: string) =>
  queryOptions({
    queryKey: ["card", card, "loan"],
    queryFn: async () => (await fetchLoanForCard(address(card))) ?? null,
    staleTime: SHOWN_FOR.yours,
  });

/** The Settle Bot's sales of this wallet's Cards, read from its transactions. */
export const salesRead = (owner: string | undefined) =>
  queryOptions({
    queryKey: walletRead(owner ?? "", "sales"),
    queryFn: owner ? () => fetchSalesOnChain(address(owner)) : skipToken,
    staleTime: SHOWN_FOR.yours,
  });

/** The Cards whose Buyback Prices decide what is shown: every Loan's, and every one in the wallet. */
const offeredCards = (loans: readonly OpenLoan[], owned: readonly OwnedCard[]) => [
  ...loans.map((l) => l.card as string),
  ...owned.map((c) => c.address as string),
];

/** A Loan's Card before its record is read: its address, a name to be replaced, no picture. */
const unreadCard = (loan: OpenLoan): CardInfo => ({
  standard: loan.standard,
  borrowable: true,
  address: loan.card,
  name: "Your Card",
  imageUrl: undefined,
  owner: loan.player,
});

/** The Cards in the wallet Your Cards lists: those Collector Crypt buys back, without a Loan on them. */
const listedInWallet = (
  loans: readonly OpenLoan[],
  owned: readonly OwnedCard[],
  offers: ReadonlyMap<string, BulkBuyback>,
) => selectHeld([...owned], new Set(loans.map((l) => l.card as string)), offers);

/** What Your Cards shows from the parts read so far. Details and pictures not read yet are left blank. */
function assembleYours(parts: {
  loans: readonly OpenLoan[];
  owned: readonly OwnedCard[];
  offers: ReadonlyMap<string, BulkBuyback>;
  info: (card: string) => CardInfo | undefined;
  picture: (card: string) => string | undefined;
}): Yours {
  const { loans, owned, offers, info, picture } = parts;
  return {
    loans: loans.map((loan) => ({
      loan,
      card: info(loan.card) ?? unreadCard(loan),
      buyback: offers.get(loan.card),
    })),
    held: listedInWallet(loans, owned, offers).map(
      ({ asset, price, expiresAt }): Reveal => ({
        packType: "",
        buyback: price,
        buybackEndsAt: expiresAt,
        card: {
          address: asset.address,
          name: asset.name,
          imageUrl: picture(asset.address),
          insuredValue: undefined,
          rarity: undefined,
        },
      }),
    ),
  };
}

/** A wallet's Cards with every detail and picture read. */
export const yoursRead = (owner: string | undefined) =>
  queryOptions({
    queryKey: walletRead(owner ?? "", "yours"),
    queryFn: owner ? ({ client }) => readYours(client, owner) : skipToken,
    staleTime: SHOWN_FOR.yours,
  });

async function readYours(client: QueryClient, owner: string): Promise<Yours> {
  const [loans, owned] = await Promise.all([
    client.fetchQuery(loansRead(owner)),
    client.fetchQuery(ownedCardsRead(owner)),
  ]);
  const cards = offeredCards(loans, owned);
  const offers =
    cards.length > 0 ? await client.fetchQuery(buybacksRead(cards)) : new Map<string, BulkBuyback>();
  const shownOwned = listedInWallet(loans, owned, offers).map((h) => h.asset);
  const [infos, pictures] = await Promise.all([
    Promise.all(loans.map((l) => client.fetchQuery(cardInfoRead(l.card, owner)))),
    Promise.all(shownOwned.map((c) => client.fetchQuery(cardPictureRead(c)))),
  ]);
  const infoByCard = new Map(loans.map((l, i) => [l.card as string, infos[i]]));
  const pictureByCard = new Map(shownOwned.map((c, i) => [c.address as string, pictures[i] ?? undefined]));
  return assembleYours({
    loans,
    owned,
    offers,
    info: (card) => infoByCard.get(card),
    picture: (card) => pictureByCard.get(card),
  });
}

/**
 * Your Cards as it is read: drawn once the Cards are found and priced, each Loan's record and each held Card's picture
 * filled in as it arrives. A refresh keeps what is shown until the new answer lands.
 */
export function useYours(player: string | undefined, includeUnpriced = false) {
  const loans = useQuery(loansRead(player));
  const owned = useQuery(ownedCardsRead(player));
  const cards = loans.data && owned.data ? offeredCards(loans.data, owned.data) : [];
  const offers = useQuery({ ...buybacksRead(cards), placeholderData: keepPreviousData });
  const loanCards = new Set<string>(loans.data?.map((l) => l.card));
  const shownOwned = includeUnpriced
    ? (owned.data ?? []).filter((c) => !loanCards.has(c.address))
    : listedInWallet(loans.data ?? [], owned.data ?? [], offers.data ?? new Map()).map((h) => h.asset);
  const infos = useQueries({ queries: (loans.data ?? []).map((l) => cardInfoRead(l.card, player)) });
  const pictures = useQueries({ queries: shownOwned.map((c) => cardPictureRead(c)) });
  const picturesByCard = new Map<string, string | undefined>(
    shownOwned.map((c, i) => [c.address, pictures[i]?.data ?? undefined]),
  );
  const infoByCard = new Map((loans.data ?? []).map((l, i) => [l.card as string, infos[i]?.data]));
  const priced = cards.length === 0 || offers.data !== undefined;
  const yours =
    player && loans.data && owned.data && priced
      ? assembleYours({
          loans: loans.data,
          owned: owned.data,
          offers: offers.data ?? new Map(),
          info: (card) => infoByCard.get(card),
          picture: (card) => picturesByCard.get(card),
        })
      : undefined;
  const failed =
    (loans.isError && !loans.data) || (owned.isError && !owned.data) || (offers.isError && !offers.data);
  const client = useQueryClient();
  return {
    yours,
    collection: includeUnpriced
      ? shownOwned.map((asset) => ({
          asset,
          imageUrl: picturesByCard.get(asset.address),
          offer: offers.data?.get(asset.address),
        }))
      : [],
    /** Drawn from the copy of the last visit saved on the device, while this visit's read runs. */
    fromLastVisit:
      player !== undefined && (readShowsSavedCopy(client, loans) || readShowsSavedCopy(client, owned)),
    error: failed ? "Could not read your Cards. Try again in a moment." : undefined,
    refresh: () => Promise.all([loans.refetch(), owned.refetch(), offers.refetch()]),
  };
}

/** What Your Cards already knows of one Card (name, picture, Buyback Price), to draw while its own screen reads it. */
export function knownCard(
  client: QueryClient,
  card: string,
  viewer: string | undefined,
): { name: string; imageUrl: string | undefined; buyback: BulkBuyback | undefined } | undefined {
  const offer = client.getQueryData(buybackRead(card).queryKey) ?? undefined;
  const info = client.getQueryData(cardInfoRead(card, viewer).queryKey);
  if (info) return { name: info.name, imageUrl: info.imageUrl, buyback: offer };
  const asset = viewer
    ? client.getQueryData(ownedCardsRead(viewer).queryKey)?.find((c) => c.address === card)
    : undefined;
  if (!asset) return undefined;
  const picture = client.getQueryData(cardPictureRead(asset).queryKey) ?? undefined;
  return { name: asset.name, imageUrl: picture, buyback: offer };
}
