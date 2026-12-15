"use client";

import { findLoanPda } from "@kasor/sdk";
import { address } from "@solana/kit";
import { QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { CardsScreen } from "@/components/CardsScreen";
import { useWallet } from "@/components/WalletContext";
import {
  buybacksRead,
  cardInfoRead,
  cardLoanRead,
  cardPictureRead,
  loansRead,
  ownedCardsRead,
  salesRead,
} from "@/lib/data/cards";
import { tokenCheckoutsOfRead } from "@/lib/data/checkout";
import { newDataClient } from "@/lib/data/client";
import { tokenTickerRead } from "@/lib/data/tokenTicker";
import { answerFetch, type FixtureAnswer, homeFixtureAnswer } from "@/lib/homeFixture";
import type { AppWallet } from "@/lib/wallet/types";
import { HERON, PUNCH, TOKENS } from "../../../test/fixtures/yours-token";

const HOUR = 3_600_000;
const WINDOW_MS = (29 * 24 + 23) * HOUR + 60_000;
const BEN = "11111111111111111111111111111112";
/** The Card Ana's Pack delivered an hour ago and she has since sold: the server still lists its delivery. */
const LEFT = address("So11111111111111111111111111111111111111112");

/**
 * Ana's Your Cards as it loads, on the real screen: her wallet holds one Card, and the chain's answer that the Card her
 * last Pack delivered now belongs to Ben arrives `late` ms after the screen is drawn. Nothing drawn may move when it does.
 */
export function YoursLoad({ wallet, late }: { wallet: AppWallet; late: number }) {
  const { chooseWallet } = useWallet();
  const [client] = useState(() => {
    const cache = newDataClient();
    const ana = wallet.address;
    const held = { address: address(HERON.card), owner: ana, name: HERON.name, uri: "", borrowable: false };
    cache.setQueryData(loansRead(ana).queryKey, []);
    cache.setQueryData(ownedCardsRead(ana).queryKey, [{ ...held, standard: "core" }]);
    cache.setQueryData(
      buybacksRead([HERON.card]).queryKey,
      // The window ends 29 days 23 hours and a minute from now, as HERON's does from the fixtures' fixed clock.
      new Map([
        [HERON.card, { available: true, price: HERON.value, expiresAt: new Date(Date.now() + WINDOW_MS) }],
      ]),
    );
    cache.setQueryData(cardPictureRead(held).queryKey, HERON.imageUrl ?? null);
    cache.setQueryData(salesRead(ana).queryKey, []);
    cache.setQueryData(tokenCheckoutsOfRead(ana).queryKey, []);
    const ticker = TOKENS[PUNCH];
    if (ticker) cache.setQueryData(tokenTickerRead(PUNCH).queryKey, { mint: PUNCH, priceUsd: 0, ...ticker });
    return cache;
  });
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let stop = () => {};
    let cancelled = false;
    let arrive: ReturnType<typeof setTimeout> | undefined;
    void findLoanPda({ card: LEFT }).then(([loan]) => {
      if (cancelled) return;
      stop = answerFetch((url, body) => answer(url, body, wallet.address, [LEFT, loan]));
      chooseWallet(wallet);
      setReady(true);
      arrive = setTimeout(() => {
        client.setQueryData(cardInfoRead(LEFT).queryKey, {
          standard: "core",
          borrowable: false,
          address: LEFT,
          name: "Cinder Fox PSA 9",
          imageUrl: "/slab-fox.webp",
          owner: BEN,
        });
        client.setQueryData(cardLoanRead(LEFT).queryKey, null);
        document.documentElement.dataset.yoursLoad = "answered";
      }, late);
    });
    return () => {
      cancelled = true;
      clearTimeout(arrive);
      delete document.documentElement.dataset.yoursLoad;
      chooseWallet(undefined);
      stop();
    };
  }, [wallet, late, client, chooseWallet]);
  return ready ? (
    <QueryClientProvider client={client}>
      <CardsScreen />
    </QueryClientProvider>
  ) : null;
}

function answer(
  url: string,
  body: string | undefined,
  wallet: string,
  unanswered: readonly string[],
): FixtureAnswer | undefined {
  const { pathname } = new URL(url, "http://fixture");
  if (pathname === "/api/purchases") {
    const delivered = Date.now() - HOUR;
    const purchase = {
      id: "delivered",
      revision: 1,
      network: "devnet",
      wallet,
      packType: null,
      createdAt: delivered,
      updatedAt: delivered,
      payment: "paid",
      chain: { seen: "finalized", error: false },
      card: { address: LEFT, name: "Cinder Fox PSA 9", imageUrl: "/slab-fox.webp", final: true },
      locksWallet: false,
      overdue: false,
    };
    return { json: { network: "devnet", wallet, seq: 1, purchases: [purchase] } };
  }
  if (pathname === "/api/checkout/cards") return { json: { cards: [{ card: HERON.card, token: PUNCH }] } };
  if (pathname === "/api/checkout/sessions") return { json: { sessions: [] } };
  const known = homeFixtureAnswer(url, { packs: [], contents: {}, markets: { state: "none" } }, body);
  // The reads that say whose the delivered Card is stay out until the fixture's late answer; so does every other read
  // of the chain or the server, so what the fixture seeded is never replaced by a live answer.
  const held = body && unanswered.some((account) => body.includes(account));
  if (held || (!known && (pathname.startsWith("/api/") || body?.includes('"jsonrpc"')))) return "pending";
  return known;
}
