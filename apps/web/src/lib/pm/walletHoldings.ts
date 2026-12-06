import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";
import { ata, creatorMarkets, readMarket } from "./client";
import { closedPositionSides, heldPositions } from "./holdings";
import { positionsFor } from "./position";
import { marketClient } from "./settings";

export async function readWalletHoldings(wallet: string, creator: string) {
  const client = await marketClient(),
    key = new PublicKey(wallet);
  const [markets, tokens] = await Promise.all([
    creatorMarkets(client, creator),
    client.connection.getParsedTokenAccountsByOwner(key, { programId: TOKEN_PROGRAM_ID }),
  ]);
  const owned = new Set<string>();
  for (const { account, pubkey } of tokens.value) {
    const info = account.data.parsed.info;
    if (info.tokenAmount.amount !== "0" && pubkey.equals(ata(new PublicKey(info.mint), key)))
      owned.add(info.mint);
  }
  const sides = markets.map(({ publicKey, account }) => ({
    market: publicKey.toBase58(),
    title: readMarket(publicKey, account).title,
    end: account.endTs.toNumber(),
    yes: account.yesMint.toBase58(),
    no: account.noMint.toBase58(),
    winner: account.winningSide,
  }));
  const linked = positionsFor(wallet);
  const held = heldPositions(sides, owned, linked, Math.floor(Date.now() / 1000));
  const unlinked = held.flatMap(({ loan, ...holding }) => (loan ? [] : [holding]));
  return { owner: wallet, held, unlinked, closed: closedPositionSides(sides, owned) };
}
