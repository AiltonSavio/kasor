"use client";

import type { Address } from "@solana/kit";
import { address } from "@solana/kit";
import { useCallback, useEffect, useState } from "react";
import {
  type BulkBuyback,
  type CoreAsset,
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

export type CardInfo = {
  /** False when the Card is not a Metaplex Core asset, so it can be sold back but not borrowed against. */
  core: boolean;
  address: string;
  name: string;
  imageUrl: string | undefined;
  owner: string | undefined;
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

/** A Card's name and image from its Core account and metadata; works for a Card the Custody holds. */
export async function fetchCardInfo(card: Address): Promise<CardInfo> {
  const { value } = await rpc.getAccountInfo(card, { commitment: "confirmed", encoding: "base64" }).send();
  // A Card minted another way (a token mint, for example) is not a Core asset: the program cannot hold it.
  const isCore = value?.owner === CORE_PROGRAM;
  const asset: CoreAsset | undefined =
    value && isCore ? parseCoreAsset(card, fromBase64(value.data[0])) : undefined;
  return {
    address: card,
    core: isCore,
    name: asset?.name ?? card,
    imageUrl: asset ? await fetchCardImage(asset.uri) : undefined,
    owner: asset?.owner,
  };
}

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
  const [yours, setYours] = useState<Yours>();
  const [error, setError] = useState<string>();
  const refresh = useCallback(async () => {
    if (!player) {
      setYours(undefined);
      return;
    }
    try {
      setError(undefined);
      setYours(await loadYours(address(player)));
    } catch {
      setError("Could not read your Cards. Try again in a moment.");
    }
  }, [player]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  return { yours, error, refresh };
}
