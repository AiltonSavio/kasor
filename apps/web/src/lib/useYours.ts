"use client";

import { findCustodyPda } from "@card-margin/sdk";
import type { Address } from "@solana/kit";
import { address } from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { useCallback, useEffect, useState } from "react";
import { fetchLegacyLending } from "./capabilities";
import { keptPicture } from "./cardPicture";
import {
  type BulkBuyback,
  cachedCardImage,
  fetchCardImage,
  fetchOwnedCards,
  fetchRecordPicture,
  parseBulkAvailable,
  parseCoreAsset,
  selectHeld,
} from "./cards";
import { fromBase64, rpc } from "./chain";
import { CORE_PROGRAM } from "./config";
import type { Reveal } from "./flow";
import { type CardStandard, fetchPlayerLoans, type OpenLoan } from "./loans";
import { chainReaders, readLegacyCard, readPnftCard, readTokenHolding } from "./pnftCards";

export type CardInfo = {
  /** What the Card is on chain: a Core asset, a Collector Crypt pNFT or legacy NFT, or something the program cannot hold. */
  standard: CardStandard | "unsupported";
  /** The Card can be borrowed against: a Core asset, a pNFT under a rule set the program accepts, or a legacy NFT while those Draws are open. */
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
  /** Who holds a mint's one token: the wallet that owns it, or the Custody. `viewer` is the wallet asking, when there is one. */
  holder: (mint: Address, viewer?: Address) => Promise<Address | undefined>;
  /** The picture address the metadata at `uri` names (on Arweave, which does not always answer). */
  image: (uri: string) => Promise<string | undefined>;
  /** The picture address this browser already loaded for the Card (see `cardPicture`). */
  kept?: (card: Address) => string | undefined;
  /** The picture address this browser already read from the metadata at `uri`. */
  cached?: (uri: string) => string | undefined;
  /** The picture address Collector Crypt's record of the Card names. */
  record?: (card: Address) => Promise<string | undefined>;
  /** Whether new Draws against legacy NFT Cards are open now; absent reads as no. */
  legacyLending?: () => Promise<boolean>;
};

/**
 * How long the record is asked alone before the metadata on Arweave is asked beside it. Our route answers from what it
 * keeps in a few milliseconds and from Collector Crypt in under a second, so Arweave is asked only when that is slow.
 */
export const RECORD_HEAD_START_MS = 1_500;

/**
 * The address of a Card's picture, from the most dependable source that has one: the address that loaded in this browser
 * before (no request); then Collector Crypt's record (its CDN, the address a pull gives); and last the Card's metadata on
 * Arweave, from the answer this browser cached or by asking. The record gets a head start: Arweave is asked only once the
 * record has named no picture or has not answered in that time, and then beside it, so a Card's screen (which waits for
 * this) never adds one source's wait to the other's. A Card read again after a borrow lost its picture when Arweave was
 * the only source and did not answer (phone test of 2026-11-29).
 */
export async function findCardPicture(
  card: Address,
  uri: string,
  readers: Pick<CardInfoReaders, "image" | "kept" | "cached" | "record">,
): Promise<string | undefined> {
  const kept = readers.kept?.(card);
  if (kept) return kept;
  const fromRecord = readers.record?.(card) ?? Promise.resolve(undefined);
  const cached = readers.cached?.(uri);
  if (cached) return (await fromRecord) ?? cached;
  const SLOW = Symbol("the head start is over");
  const early = await Promise.race([
    fromRecord,
    new Promise<typeof SLOW>((resolve) => setTimeout(() => resolve(SLOW), RECORD_HEAD_START_MS)),
  ]);
  if (early !== SLOW) return early ?? (await readers.image(uri));
  const fromMetadata = readers.image(uri);
  // not waited for when the record answers
  fromMetadata.catch(() => undefined);
  return (await fromRecord) ?? (await fromMetadata);
}

/** How `findPnftHolder` reads the chain. Each token account comes back as at least its first 72 bytes. */
export type HolderReads = {
  /** Several token accounts in one request, in order; null for one that does not exist. A failure is thrown. */
  tokenAccounts: (addresses: Address[]) => Promise<(Uint8Array | null)[]>;
  /** Every token account a wallet owns for one mint, at any address. */
  walletAccounts: (owner: Address, mint: Address) => Promise<Uint8Array[]>;
  /** The token account holding a mint's one token, from the network's largest-holder list. */
  largestHolding: (mint: Address) => Promise<Address | undefined>;
};

/** The owner of the first account that holds exactly this mint's one token. */
function holderIn(mint: Address, accounts: readonly (Uint8Array | null)[]): Address | undefined {
  for (const data of accounts) {
    const held = data ? readTokenHolding(data) : undefined;
    if (held?.mint === mint && held.amount === 1n) return held.owner;
  }
  return undefined;
}

/**
 * Who holds a pNFT's one token. A pNFT normally sits in an associated token account, so the two places it is looked for
 * first are derived, not searched: its Custody's account and the asking wallet's, read in one request whose failure is the
 * caller's. Then the asking wallet's own accounts for this mint at any address, and last the network's largest holder.
 * Those two are optional: public devnet refuses `getTokenLargestAccounts` to everyone with 429 for long stretches, and a
 * holder that cannot be read leaves the owner unknown instead of failing the whole Card.
 */
export async function findPnftHolder(
  mint: Address,
  viewer: Address | undefined,
  reads: HolderReads,
): Promise<Address | undefined> {
  const [custody] = await findCustodyPda({ card: mint });
  const derived = await Promise.all(
    (viewer ? [custody, viewer] : [custody]).map(
      async (owner) =>
        (await findAssociatedTokenPda({ owner, mint, tokenProgram: TOKEN_PROGRAM_ADDRESS }))[0],
    ),
  );
  const found = holderIn(mint, await reads.tokenAccounts(derived));
  if (found) return found;
  if (viewer) {
    const own = await reads.walletAccounts(viewer, mint).catch(() => []);
    const mine = holderIn(mint, own);
    if (mine) return mine;
  }
  try {
    const largest = await reads.largestHolding(mint);
    return largest ? holderIn(mint, await reads.tokenAccounts([largest])) : undefined;
  } catch {
    return undefined;
  }
}

const chainCardReaders: CardInfoReaders = {
  async account(a) {
    const { value } = await rpc.getAccountInfo(a, { commitment: "confirmed", encoding: "base64" }).send();
    return value ? { owner: value.owner, data: fromBase64(value.data[0]) } : null;
  },
  async metadata(mint) {
    const [data] = await chainReaders.readMetadata([mint]);
    return data ?? null;
  },
  holder: (mint, viewer) =>
    findPnftHolder(mint, viewer, {
      async tokenAccounts(addresses) {
        const { value } = await rpc
          .getMultipleAccounts(addresses, {
            commitment: "confirmed",
            encoding: "base64",
            dataSlice: { offset: 0, length: 72 },
          })
          .send();
        return value.map((account) => (account ? fromBase64(account.data[0]) : null));
      },
      async walletAccounts(owner, mint) {
        const { value } = await rpc
          .getTokenAccountsByOwner(
            owner,
            { mint },
            { commitment: "confirmed", encoding: "base64", dataSlice: { offset: 0, length: 72 } },
          )
          .send();
        return value.map(({ account }) => fromBase64(account.data[0]));
      },
      async largestHolding(m) {
        const { value } = await rpc.getTokenLargestAccounts(m, { commitment: "confirmed" }).send();
        return value.find((l) => l.amount === "1")?.address;
      },
    }),
  image: fetchCardImage,
  kept: keptPicture,
  cached: cachedCardImage,
  record: fetchRecordPicture,
  legacyLending: () => fetchLegacyLending(),
};

/**
 * A Card's name, image, holder and standard, from the account its address names: a Core asset, or the mint of a Collector
 * Crypt pNFT (its Metadata names it, the token account says who holds it). Works for a Card the Custody holds.
 */
export async function readCardInfo(
  card: Address,
  readers: CardInfoReaders = chainCardReaders,
  viewer?: Address,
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
      imageUrl: await findCardPicture(card, asset.uri, readers),
      owner: asset.owner,
    };
  }
  if (found.owner === TOKEN_PROGRAM_ADDRESS) {
    // The holder does not depend on the Metadata, so it is asked at the same time instead of after the image.
    const holder = readers.holder(card, viewer);
    holder.catch(() => undefined);
    const metadata = await readers.metadata(card);
    const legacy = metadata ? readLegacyCard(metadata) : undefined;
    if (legacy && legacy.mint === card) {
      const [imageUrl, owner, lending] = await Promise.all([
        findCardPicture(card, legacy.uri, readers),
        holder,
        readers.legacyLending?.().catch(() => false) ?? false,
      ]);
      return {
        standard: "legacy",
        borrowable: lending,
        address: card,
        name: legacy.name,
        imageUrl,
        owner,
      };
    }
    const pnft = metadata ? readPnftCard(metadata) : undefined;
    if (!pnft || pnft.mint !== card) return unsupported;
    const [imageUrl, owner] = await Promise.all([findCardPicture(card, pnft.uri, readers), holder]);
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

export const fetchCardInfo = (card: Address, viewer?: Address) =>
  readCardInfo(card, chainCardReaders, viewer);

/** The Player's Loans, and the Cards still in their wallet that have a buyback available. Read from the chain. */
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
