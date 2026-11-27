"use client";

import type { Address } from "@solana/kit";
import { address } from "@solana/kit";
import { TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { useCallback, useEffect, useState } from "react";
import {
  type BulkBuyback,
  fetchCardImage,
  fetchOwnedCards,
  parseBulkAvailable,
  parseCoreAsset,
  selectHeld,
} from "./cards";
import { fromBase64, rpc } from "./chain";
import { CORE_PROGRAM } from "./config";
import type { Reveal } from "./flow";
import { fetchPlayerLoans, type OpenLoan } from "./loans";
import { chainReaders, readPnftCard, readTokenHolding } from "./pnftCards";

export type CardInfo = {
  /** What the Card is on chain: a Core asset, a Collector Crypt pNFT, or something the program cannot hold. */
  standard: "core" | "pnft" | "unsupported";
  /** The Card can be borrowed against: a Core asset, or a pNFT under a rule set the program accepts. */
  borrowable: boolean;
  address: string;
  name: string;
  imageUrl: string | undefined;
  owner: string | undefined;
  /** The rule set a pNFT's Metadata names (null for none); undefined for any other Card. */
  ruleSet?: Address | null;
};
export type LoanItem = { loan: OpenLoan; card: CardInfo; buyback: BulkBuyback | undefined };

export type Yours = { loans: LoanItem[]; held: Reveal[] };

async function postBulk(addresses: string[]): Promise<Map<string, BulkBuyback>> {
  if (addresses.length === 0) return new Map();
  const res = await fetch("/api/cc/buyback/available/bulk", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ nftAddresses: addresses.slice(0, 100) }),
  });
  return parseBulkAvailable(res.status, await res.json().catch(() => ({})));
}

export type CardInfoReaders = {
  account: (a: Address) => Promise<{ owner: Address; data: Uint8Array } | null>;
  /** The Token Metadata account of a mint; null when it has none. */
  metadata: (mint: Address) => Promise<Uint8Array | null>;
  /** Who holds a mint's one token: the wallet that owns it, or the Custody. */
  holder: (mint: Address) => Promise<Address | undefined>;
  image: (uri: string) => Promise<string | undefined>;
};

const chainCardReaders: CardInfoReaders = {
  async account(a) {
    const { value } = await rpc.getAccountInfo(a, { commitment: "confirmed", encoding: "base64" }).send();
    return value ? { owner: value.owner, data: fromBase64(value.data[0]) } : null;
  },
  async metadata(mint) {
    const [data] = await chainReaders.readMetadata([mint]);
    return data ?? null;
  },
  async holder(mint) {
    const { value: largest } = await rpc.getTokenLargestAccounts(mint, { commitment: "confirmed" }).send();
    const top = largest.find((l) => l.amount === "1");
    if (!top) return undefined;
    const { value } = await rpc
      .getAccountInfo(top.address, {
        commitment: "confirmed",
        encoding: "base64",
        dataSlice: { offset: 0, length: 72 },
      })
      .send();
    return value ? readTokenHolding(fromBase64(value.data[0]))?.owner : undefined;
  },
  image: fetchCardImage,
};

/**
 * A Card's name, image, holder and standard, from the account its address names: a Core asset, or the mint of a Collector
 * Crypt pNFT (its Metadata names it, the token account says who holds it). Works for a Card the Custody holds.
 */
export async function readCardInfo(
  card: Address,
  readers: CardInfoReaders = chainCardReaders,
): Promise<CardInfo> {
  const found = await readers.account(card);
  const unsupported: CardInfo = {
    standard: "unsupported",
    borrowable: false,
    address: card,
    name: card,
    imageUrl: undefined,
    owner: undefined,
  };
  if (!found) return unsupported;
  if (found.owner === CORE_PROGRAM) {
    const asset = parseCoreAsset(card, found.data);
    if (!asset) return unsupported;
    return {
      standard: "core",
      borrowable: true,
      address: card,
      name: asset.name,
      imageUrl: await readers.image(asset.uri),
      owner: asset.owner,
    };
  }
  if (found.owner === TOKEN_PROGRAM_ADDRESS) {
    // The holder does not depend on the Metadata, so it is asked at the same time instead of after the image.
    const holder = readers.holder(card);
    holder.catch(() => undefined);
    const metadata = await readers.metadata(card);
    const pnft = metadata ? readPnftCard(metadata) : undefined;
    if (!pnft || pnft.mint !== card) return unsupported;
    const [imageUrl, owner] = await Promise.all([readers.image(pnft.uri), holder]);
    return {
      standard: "pnft",
      borrowable: pnft.borrowable,
      address: card,
      name: pnft.name,
      imageUrl,
      owner,
      ruleSet: pnft.ruleSet,
    };
  }
  return unsupported;
}

export const fetchCardInfo = (card: Address) => readCardInfo(card);

/** The Player's Loans, and the Cards still in their wallet that have a buyback available. Read from the chain. */
export async function loadYours(player: Address): Promise<Yours> {
  const [loans, owned] = await Promise.all([fetchPlayerLoans(player), fetchOwnedCards(player)]);
  const buybacks = await postBulk([...loans.map((l) => l.card), ...owned.map((c) => c.address)]);
  const loanItems = await Promise.all(
    loans.map(async (loan) => ({
      loan,
      card: await fetchCardInfo(loan.card),
      buyback: buybacks.get(loan.card),
    })),
  );
  const held = await Promise.all(
    selectHeld(owned, new Set(loans.map((l) => l.card)), buybacks).map(
      async ({ asset, price, expiresAt }): Promise<Reveal> => ({
        packType: "",
        buyback: price,
        buybackEndsAt: expiresAt,
        card: {
          address: asset.address,
          name: asset.name,
          imageUrl: await fetchCardImage(asset.uri),
          insuredValue: undefined,
          rarity: undefined,
        },
      }),
    ),
  );
  return { loans: loanItems, held };
}

/** Loads `loadYours` for a connected wallet, and again when `refresh` is called. */
export function useYours(player: string | undefined) {
  // What was read is kept with the wallet it was read for: after a switch of wallet the last one's Cards are not shown (nor
  // counted against the new wallet's bets) while the new one's are still loading.
  const [read, setRead] = useState<{ player: string; yours: Yours }>();
  const [error, setError] = useState<string>();
  const refresh = useCallback(async () => {
    if (!player) {
      setRead(undefined);
      return;
    }
    try {
      setError(undefined);
      const yours = await loadYours(address(player));
      setRead({ player, yours });
    } catch {
      setError("Could not read your Cards. Try again in a moment.");
    }
  }, [player]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  return { yours: read && read.player === player ? read.yours : undefined, error, refresh };
}
