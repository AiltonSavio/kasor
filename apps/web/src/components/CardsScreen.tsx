"use client";

import { lazy, Suspense, useEffect } from "react";
import { HOME } from "@/lib/routes";
import { rememberedWalletAddress } from "@/lib/walletHint";
import { Button } from "./Button";
import { PackFace } from "./PackArt";
import { SiteHeader } from "./SiteHeader";
import { useViewer } from "./useViewer";
import { useWallet } from "./WalletContext";
import { SkeletonFromLastVisit } from "./YoursSizes";

const loadYourCards = () => import("./YourCards");
/** A wallet's Cards read the chain: their code loads once there is a wallet, so a visit with none never downloads it. */
const YourCards = lazy(() => loadYourCards().then((m) => ({ default: m.YourCards })));
// A remembered wallet is asked back as the page starts, so its Cards' code starts loading then too, not after it is back.
if (typeof window !== "undefined" && rememberedWalletAddress()) void loadYourCards();

/** Your Cards with no wallet connected. */
export function NoCards({ connect }: { connect: () => void }) {
  return (
    <div className="cards-empty">
      <div className="empty-packs" aria-hidden="true">
        {[
          { place: "left", price: 25, category: "Pokémon" },
          { place: "centre", price: 5000, category: "One Piece" },
          { place: "right", price: 100, category: "Basketball" },
        ].map(({ place, price, category }) => (
          <PackFace
            key={place}
            className={`empty-pack empty-pack-${place}`}
            category={category}
            price={price}
          />
        ))}
      </div>
      <p className="empty-line">No Cards yet.</p>
      <Button variant="primary" className="empty-cta" href={HOME}>
        Find a token
      </Button>
      <p className="empty-connect">
        Already have Cards?{" "}
        <Button variant="quiet" size="text" onClick={connect} aria-haspopup="dialog">
          Connect wallet
        </Button>
      </p>
    </div>
  );
}

function CardsHead() {
  return (
    <div className="cards-head">
      <h1 className="screen-title">Your Cards</h1>
    </div>
  );
}

export function CardsScreen() {
  const { restoring, openConnect, connectOpen } = useWallet();
  // The connected wallet, or the remembered one's address while it comes back: its Cards are read from either.
  const viewer = useViewer();
  // A Player who opens Connect is about to have Cards to show.
  useEffect(() => {
    if (connectOpen) void loadYourCards();
  }, [connectOpen]);
  return (
    <div className="page">
      <SiteHeader />
      {viewer ? (
        <Suspense
          fallback={
            <main className="cards-screen">
              <CardsHead />
              <SkeletonFromLastVisit wallet={viewer} />
            </main>
          }
        >
          <YourCards viewer={viewer} />
        </Suspense>
      ) : (
        <main className="cards-screen">
          <CardsHead />
          {restoring ? <SkeletonFromLastVisit wallet={undefined} /> : <NoCards connect={openConnect} />}
        </main>
      )}
    </div>
  );
}
