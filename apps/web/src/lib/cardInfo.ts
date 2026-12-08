import {
  dasOverHttp,
  findAssociatedTokenPda,
  findCustodyPda,
  holdsNoAccount,
  TOKEN_PROGRAM_ADDRESS,
} from "@kasor/sdk";
import type { Address } from "@solana/kit";
import { fetchCompressedLending, fetchLegacyLending } from "./capabilities";
import { keptPicture } from "./cardPicture";
import { cachedCardImage, fetchCardImage, fetchRecordPicture, parseCoreAsset } from "./cards";
import { fromBase64, rpc } from "./chain";
import { readCompressedAsset } from "./compressedCards";
import { CORE_PROGRAM, RPC_URL } from "./config";
import type { CardStandard } from "./loans";
import { chainReaders, readLegacyCard, readPnftCard, readTokenHolding } from "./pnftCards";

export type CardInfo = {
  standard: CardStandard | "unsupported";
  borrowable: boolean;
  address: string;
  name: string;
  imageUrl: string | undefined;
  owner: string | undefined;
  ruleSet?: Address | null;
};

export type CardInfoReaders = {
  account: (a: Address) => Promise<{ owner: Address; data: Uint8Array } | null>;
  metadata: (mint: Address) => Promise<Uint8Array | null>;
  holder: (mint: Address, viewer?: Address) => Promise<Address | undefined>;
  image: (uri: string) => Promise<string | undefined>;
  kept?: (card: Address) => string | undefined;
  cached?: (uri: string) => string | undefined;
  record?: (card: Address) => Promise<string | undefined>;
  legacyLending?: () => Promise<boolean>;
  /** The DAS API's `getAsset` for an address with no account of its own; `null` when it knows none. */
  compressedAsset?: (card: Address) => Promise<unknown>;
  compressedLending?: () => Promise<boolean>;
};

export const RECORD_HEAD_START_MS = 1_500;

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
  fromMetadata.catch(() => undefined);
  return (await fromRecord) ?? (await fromMetadata);
}

export type HolderReads = {
  tokenAccounts: (addresses: Address[]) => Promise<(Uint8Array | null)[]>;
  walletAccounts: (owner: Address, mint: Address) => Promise<Uint8Array[]>;
  largestHolding: (mint: Address) => Promise<Address | undefined>;
};

function holderIn(mint: Address, accounts: readonly (Uint8Array | null)[]): Address | undefined {
  for (const data of accounts) {
    const held = data ? readTokenHolding(data) : undefined;
    if (held?.mint === mint && held.amount === 1n) return held.owner;
  }
  return undefined;
}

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

export const chainCardReaders: CardInfoReaders = {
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
  compressedAsset: (card) => dasOverHttp(RPC_URL)("getAsset", { id: card }),
  compressedLending: () => fetchCompressedLending(),
};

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
  if (!found || holdsNoAccount(found)) {
    const compressed = readCompressedAsset(await readers.compressedAsset?.(card));
    if (!compressed || compressed.address !== card) return unsupported;
    const [imageUrl, lending] = await Promise.all([
      findCardPicture(card, compressed.uri, readers),
      readers.compressedLending?.().catch(() => false) ?? false,
    ]);
    return {
      standard: "compressed",
      borrowable: lending && compressed.unencumbered,
      address: card,
      name: compressed.name,
      imageUrl,
      owner: compressed.owner,
    };
  }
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
