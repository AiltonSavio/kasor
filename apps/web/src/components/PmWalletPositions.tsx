"use client";

import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";
import { useEffect, useState } from "react";
import { showsNeverShown } from "@/lib/playerWords";
import { ata, creatorMarkets, readMarket } from "@/lib/pm/client";
import { type ClosedSides, closedPositionSides, type Holding, unlinkedHoldings } from "@/lib/pm/holdings";
import { positionsFor } from "@/lib/pm/position";
import { builder, marketClient } from "@/lib/pm/settings";
import { PmPosition } from "./PmPosition";

export function PmWalletPositions({
  owner,
  onRead,
  payoutHere = true,
}: {
  owner: string;
  onRead?: (result: { owner: string; closed: ClosedSides }) => void;
  /** False beside an open Loan: winnings are taken with its Repay (ticket 46), never paid out on their own there. */
  payoutHere?: boolean;
}) {
  const [result, setResult] = useState<{ owner: string; holdings: Holding[]; failed?: boolean }>();
  useEffect(() => {
    if (!builder) return;
    const creator = builder;
    let active = true;
    async function read() {
      try {
        const client = await marketClient(),
          key = new PublicKey(owner);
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
          yes: account.yesMint.toBase58(),
          no: account.noMint.toBase58(),
          winner: account.winningSide,
        }));
        const shown = sides.filter((m) => !showsNeverShown(m.title));
        const holdings = unlinkedHoldings(
          shown,
          owned,
          positionsFor(owner)
            .filter((p) => p.position.signature)
            .map((p) => p.position),
        );
        if (active) {
          setResult({ owner, holdings });
          onRead?.({ owner, closed: closedPositionSides(sides, owned) });
        }
      } catch {
        if (active) setResult({ owner, holdings: [], failed: true });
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
  }, [owner, onRead]);
  if (result?.owner !== owner) return null;
  if (result.failed)
    return <p role="status">Other prediction positions could not be read from your wallet.</p>;
  return result.holdings.map((h) => (
    <PmPosition key={h.market + h.side} position={{ ...h, owner }} payoutHere={payoutHere} />
  ));
}
