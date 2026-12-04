"use client";

import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";
import { useEffect, useState } from "react";
import { ata, creatorMarkets, readMarket } from "@/lib/pm/client";
import {
  type ClosedSides,
  closedPositionSides,
  type HeldPosition,
  type Holding,
  heldPositions,
} from "@/lib/pm/holdings";
import { positionsFor } from "@/lib/pm/position";
import { builder, marketClient } from "@/lib/pm/settings";

export type WalletHoldings = {
  owner: string;
  /** Every side the wallet holds, a Loan's bets included: the Predictions screen's positions. */
  held: HeldPosition[];
  /** The sides no Loan of this browser bought: what a Loan's screen shows beside its own bet. */
  unlinked: Holding[];
  closed: ClosedSides;
  failed?: boolean;
};

/** The wallet's prediction shares on our markets, read again every minute and when the window gets focus. */
export function useWalletHoldings(owner: string | undefined): WalletHoldings | undefined {
  const [result, setResult] = useState<WalletHoldings>();
  useEffect(() => {
    if (!builder || !owner) return;
    const creator = builder;
    const wallet = owner;
    let active = true;
    async function read() {
      try {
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
        if (active) setResult({ owner: wallet, held, unlinked, closed: closedPositionSides(sides, owned) });
      } catch {
        if (active) setResult({ owner: wallet, held: [], unlinked: [], closed: {}, failed: true });
      }
    }
    void read();
    const timer = window.setInterval(read, 60000);
    window.addEventListener("focus", read);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", read);
    };
  }, [owner]);
  return result?.owner === owner ? result : undefined;
}
