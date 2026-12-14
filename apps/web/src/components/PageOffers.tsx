"use client";

import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import { type GuideOffers, ONLY_RIP } from "@/lib/guideChoices";

const OffersContext = createContext<{
  offers: GuideOffers;
  setOffers: (offers: GuideOffers | undefined) => void;
}>({ offers: ONLY_RIP, setOffers: () => {} });

/** What the page on screen offers beside Rip, as it said with `useOffersOnScreen`; with nothing said, only Rip. */
export function PageOffersProvider({ children }: { children: ReactNode }) {
  const [said, setOffers] = useState<GuideOffers>();
  const value = useMemo(() => ({ offers: said ?? ONLY_RIP, setOffers }), [said]);
  return <OffersContext.Provider value={value}>{children}</OffersContext.Provider>;
}

/** What the page on screen offers beside Rip: How it works' overview and a Pack's borrow notice follow it. */
export const usePageOffers = () => useContext(OffersContext).offers;

/** Said by a page while it is on screen: what it offers beside Rip. */
export function useOffersOnScreen({ split, borrow, ripAgain }: GuideOffers) {
  const { setOffers } = useContext(OffersContext);
  useEffect(() => {
    setOffers({ split, borrow, ripAgain });
    return () => setOffers(undefined);
  }, [setOffers, split, borrow, ripAgain]);
}

/** A fixed answer to `usePageOffers`, for a fixture screen or a test. */
export function ShownOffers({ offers, children }: { offers: GuideOffers; children: ReactNode }) {
  const value = useMemo(() => ({ offers, setOffers: () => {} }), [offers]);
  return <OffersContext.Provider value={value}>{children}</OffersContext.Provider>;
}
