"use client";

import type { Address } from "@solana/kit";
import { address } from "@solana/kit";
import { useCallback, useEffect, useState } from "react";
import { type CardInfo, chainCardReaders, fetchCardInfo, findCardPicture } from "./cardInfo";
import { type BulkBuyback, fetchOwnedCards, parseBulkAvailable, selectHeld } from "./cards";
import type { Reveal } from "./flow";
import { fetchPlayerLoans, type OpenLoan } from "./loans";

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

export async function loadYours(player: Address): Promise<Yours> {
  const [loans, owned] = await Promise.all([fetchPlayerLoans(player), fetchOwnedCards(player)]);
  const buybacks = await postBulk([...loans.map((l) => l.card), ...owned.map((c) => c.address)]);
  const loanItems = await Promise.all(
    loans.map(async (loan) => ({
      loan,
      card: await fetchCardInfo(loan.card, player),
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
          imageUrl: await findCardPicture(asset.address, asset.uri, chainCardReaders),
          insuredValue: undefined,
          rarity: undefined,
        },
      }),
    ),
  );
  return { loans: loanItems, held };
}

export function useYours(player: string | undefined) {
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
