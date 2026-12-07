"use client";

import { type Address, address } from "@solana/kit";
import { useRouter, useSearchParams, useSelectedLayoutSegment } from "next/navigation";
import { lazy, Suspense, useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { claimPress, type Press, peekPress, pressTarget } from "@/lib/arrivalPress";
import { fetchBuyback, isMine, packOf, stashedReveal } from "@/lib/cardData";
import { fetchCardInfo } from "@/lib/cardInfo";
import { NETWORK } from "@/lib/config";
import type { Reveal } from "@/lib/flow";
import { browserStore, soldRecord } from "@/lib/history";
import { isJustRipped } from "@/lib/justRipped";
import { behind, type Landed } from "@/lib/loanModel/catchUp";
import type { LoanRef } from "@/lib/loanRef";
import { fetchLoanForCard } from "@/lib/loans";
import { type Position, remembered } from "@/lib/pm/position";
import { useSettlePending } from "@/lib/pm/useSettlePending";
import { readMayLand } from "@/lib/readLanding";
import { ripMark } from "@/lib/ripTiming";
import { CARDS, cardPath } from "@/lib/routes";
import { readSalePayout } from "@/lib/salePayout";
import { useScrollTopOnChange } from "@/lib/scrollTop";
import { parseTicketSelection } from "@/lib/ticketAddress";

import { Button } from "./Button";
import { borrowWords } from "./borrowWords";
import { CardBetsWhenAny } from "./CardBetsWhenAny";
import { CardData } from "./CardData";
import { CardWait } from "./LazyCardWait";
import { OwnedCard } from "./OwnedCard";
import { SiteHeader } from "./SiteHeader";
import { CardScreenSkeleton, SoldSkeleton } from "./Skeletons";
import { useWallet } from "./WalletContext";

// Drawn only for a Card with a Loan.
const LoanView = lazy(() => import("./LoanView").then((m) => ({ default: m.LoanView })));
/** A sold Card's screen and its receipt, loaded only for a sold Card. */
const SoldView = lazy(() => import("./SoldView").then((m) => ({ default: m.SoldView })));

type Loaded =
  /** `opened`: the Loan has just paid out on this screen, so a read that does not find it yet is a node catching up. */
  | { kind: "loan"; opened?: { then?: "repay" | "giveup" } }
  | {
      kind: "owned";
      reveal: Reveal;
      resume: boolean;
      borrowable: boolean;
      kept?: { ref: LoanRef; position: Position };
    }
  | { kind: "sold"; name: string; imageUrl?: string; received?: bigint; signature?: string }
  | { kind: "other" };

export function CardScreen({ card }: { card: string }) {
  const { wallet, restoring } = useWallet();
  const [press, pressUsed] = useArrivalPress(card);
  const pressedAt = press?.price;
  return (
    <>
      <CardForViewer
        key={wallet?.address ?? "disconnected"}
        card={card}
        viewer={wallet?.address}
        restoring={restoring}
        pressedAt={pressedAt}
        onPressUsed={pressUsed}
      />
      {press !== undefined ? (
        <CardWait
          arrival
          borrow={borrowWords(
            {
              at: "running",
              about: {
                choice: press.side
                  ? {
                      kind: "pm",
                      principal: press.price,
                      minDeadline: 0n,
                      pm: { market: "", side: press.side, minimum: 0, title: "", end: 0 },
                    }
                  : {
                      kind: "seat",
                      principal: press.price,
                      minDeadline: 0n,
                      seat: { split: "", answer: 0 },
                      label: "",
                    },
                owed: press.price,
              },
              step: "secure",
              wallet: false,
            },
            { walletName: wallet?.name ?? "", now: 0 },
          )}
          card={{ address: card, imageUrl: press.imageUrl, name: press.name }}
          actions={[]}
        />
      ) : null}
    </>
  );
}

const NO_WAIT_MS = 400;
const HAND_OVER_LIMIT_MS = 3_000;

function borrowWaitReady(): boolean | undefined {
  const real = document.querySelector<HTMLElement>(".card-wait:not(.arrival):not(.card-wait-cover)");
  if (!real) return undefined;
  const faded =
    getComputedStyle(real).opacity === "1" && real.getAnimations().every((a) => a.playState === "finished");
  const picture = real.querySelector("img");
  return faded && (!picture || (picture.complete && picture.naturalWidth > 0));
}

function useArrivalPress(card: string): [Press | undefined, () => void] {
  const trade = useSelectedLayoutSegment() === "trade";
  const query = useSearchParams();
  const claimed = useRef(false);
  const selectionNow = () => (trade ? parseTicketSelection(query) : undefined);
  const [press, setPress] = useState<Press | undefined>(() => {
    const s = selectionNow();
    return s && pressTarget(s) ? peekPress(card, s) : undefined;
  });
  const arrive = useEffectEvent(() => {
    if (claimed.current) return;
    claimed.current = true;
    const selection = selectionNow();
    const taken = selection && pressTarget(selection) ? claimPress(card, selection) : undefined;
    setPress(taken);
    if (!taken) return;
    document.body.classList.add("borrow-arrived");
    return () => document.body.classList.remove("borrow-arrived");
  });
  useEffect(() => arrive(), []);
  const used = useCallback(() => {
    const from = performance.now();
    let readyFrames = 0;
    const look = () => {
      const ready = borrowWaitReady();
      const waited = performance.now() - from;
      readyFrames = ready ? readyFrames + 1 : 0;
      if (readyFrames >= 2 || (ready === undefined && waited > NO_WAIT_MS) || waited > HAND_OVER_LIMIT_MS)
        setPress(undefined);
      else requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }, []);
  return [press, used];
}

function CardForViewer({
  card,
  viewer,
  restoring,
  pressedAt,
  onPressUsed,
}: {
  card: string;
  viewer?: Address;
  restoring: boolean;
  pressedAt?: bigint;
  onPressUsed: () => void;
}) {
  const trade = useSelectedLayoutSegment() === "trade";
  const query = useSearchParams();
  const router = useRouter();
  const [checkedForTicket, setCheckedForTicket] = useState(false);
  const [loaded, setLoadedNow] = useState<Loaded>();
  useEffect(() => {
    if (pressedAt !== undefined && loaded && (loaded.kind !== "owned" || !trade)) onPressUsed();
  }, [pressedAt, loaded, trade, onPressUsed]);
  useScrollTopOnChange(loaded?.kind);
  const [failed, setFailed] = useState(false);

  const latest = useRef(0);
  const waiting = useRef(false);
  const fromRip = useRef(false);
  const shown = useRef(false);
  const landed = useRef<Landed | undefined>(undefined);
  const readAgain = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const load = useCallback(async () => {
    const ticket = ++latest.current;
    const setLoaded = (next: Loaded) => {
      if (ticket !== latest.current || !readMayLand(next, waiting.current)) return;
      shown.current = true;
      setCheckedForTicket(true);
      setFailed(false);
      setLoadedNow(next);
    };
    // Right after a rip the devnet RPC can lag behind the transaction: ask a few times before giving up.
    for (let attempt = 0; attempt < 4; attempt++) {
      if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 1200));
      if (ticket !== latest.current) return;
      try {
        return await read();
      } catch {}
    }
    if (ticket === latest.current && !fromRip.current && !shown.current) setFailed(true);

    async function read() {
      const cardAddress = address(card);
      const infoRead = fetchCardInfo(cardAddress, viewer ? address(viewer) : undefined);
      const buybackRead = fetchBuyback(card);
      infoRead.catch(() => undefined);
      buybackRead.catch(() => undefined);
      const loan = await fetchLoanForCard(cardAddress);
      const behindDraw = behind(landed.current, { loan });
      if (!behindDraw) landed.current = undefined;
      if (loan?.state === "drawn") return setLoaded({ kind: "loan" });
      if (behindDraw) throw new Error("the chain has not caught up with the borrow and bet");
      const [info, buyback] = await Promise.all([infoRead, buybackRead]);
      const stashed = stashedReveal(card);
      const mine = isMine({ loan, info, stashed: stashed !== undefined, viewer });
      const ours = mine && buyback?.available === true;
      if (!ours) {
        if (behind(fromRip.current ? { ripped: true } : undefined, { loan, ours }))
          throw new Error("the chain has not caught up with the rip");
        const sale = viewer ? soldRecord(browserStore(), viewer, card) : undefined;
        if (viewer && sale && sale.price === undefined) {
          const received = await readSalePayout(sale, viewer);
          return setLoaded({
            kind: "sold",
            name: sale.name,
            imageUrl: sale.imageUrl,
            received,
            signature: sale.signature,
          });
        }
        return setLoaded(sale ? { kind: "loan" } : { kind: "other" });
      }
      ripMark("screen-read");
      const depositRef = loan?.state === "deposited" ? { card, loanNumber: loan.loanNumber } : undefined;
      const position = depositRef ? remembered(depositRef) : null;
      setLoaded({
        kind: "owned",
        ...(depositRef && position?.pending ? { kept: { ref: depositRef, position } } : {}),
        resume: loan?.state === "deposited",
        borrowable: info.borrowable,
        reveal: {
          packType: packOf(card) ?? "",
          buyback: buyback.price,
          buybackEndsAt: buyback.expiresAt,
          card: {
            address: card,
            name: info.name,
            imageUrl: info.imageUrl ?? stashed?.card.imageUrl,
            insuredValue: stashed?.card.insuredValue,
            rarity: stashed?.card.rarity,
          },
        },
      });
    }
  }, [card, viewer]);

  const kept = loaded?.kind === "owned" ? loaded.kept : undefined;
  useSettlePending(kept?.ref, kept?.position, (next) => {
    const loanNumber = kept?.ref.loanNumber;
    landed.current = next?.signature !== undefined ? { borrow: { loanNumber } } : undefined;
    const readUntilDrawn = async (left: number) => {
      if (left === 0) landed.current = undefined;
      await load();
      if (landed.current !== undefined)
        readAgain.current = setTimeout(() => void readUntilDrawn(left - 1), 3_000);
    };
    void readUntilDrawn(10);
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: the reads still waiting for this Card stop when it changes or the screen closes
  useEffect(
    () => () => {
      clearTimeout(readAgain.current);
      landed.current = undefined;
    },
    [card],
  );

  const initialTrade = useRef(trade);
  useEffect(() => {
    if (restoring) return;
    const ripped =
      !initialTrade.current && isJustRipped(sessionStorage, card, viewer) ? stashedReveal(card) : undefined;
    fromRip.current = ripped !== undefined;
    shown.current = false;
    setFailed(false);
    if (ripped) ripMark("screen-read");
    setLoadedNow(
      ripped
        ? {
            kind: "owned",
            resume: false,
            borrowable: true,
            reveal: { ...ripped, packType: packOf(card) ?? "" },
          }
        : undefined,
    );
    void load();
    return () => {
      latest.current++;
    };
  }, [load, card, viewer, restoring]);

  const lastTrade = useRef(trade);
  useEffect(() => {
    if (trade && !lastTrade.current) {
      fromRip.current = false;
      shown.current = false;
      setCheckedForTicket(false);
      void load();
    }
    lastTrade.current = trade;
  }, [trade, load]);

  const rejectTicket = !restoring && (!viewer || (loaded && (loaded.kind !== "owned" || !loaded.borrowable)));
  useEffect(() => {
    if (trade && rejectTicket) router.replace(cardPath(card));
  }, [trade, rejectTicket, card, router]);

  const knownSale = viewer ? soldRecord(browserStore(), viewer, card) : undefined;

  return (
    <div className="page">
      <SiteHeader />
      {failed ? (
        <main className="screen">
          <h1 className="title">Could not read this Card</h1>
          <p className="subtitle">The Solana network did not answer.</p>
          <div className="actions">
            <Button
              variant="primary"
              onClick={() => {
                setFailed(false);
                void load();
              }}
            >
              Try again
            </Button>
            <Button href={CARDS}>Your Cards</Button>
          </div>
        </main>
      ) : !loaded || (trade && rejectTicket) ? (
        knownSale ? (
          <SoldSkeleton lines={knownSale.price === undefined ? 1 : 3} />
        ) : (
          <CardScreenSkeleton label="Opening your Card" />
        )
      ) : loaded.kind === "owned" && loaded.kept ? (
        <CardScreenSkeleton label="Checking your borrow and bet with Solana" />
      ) : loaded.kind === "owned" ? (
        <OwnedCard
          checkingTicket={trade && (!lastTrade.current || !checkedForTicket)}
          selection={trade ? parseTicketSelection(query) : undefined}
          pressedAt={pressedAt}
          onPressUsed={onPressUsed}
          reveal={loaded.reveal}
          borrowable={loaded.borrowable}
          depositedWhenOpened={loaded.resume}
          onChanged={() => load()}
          onWaiting={(on) => {
            waiting.current = on;
          }}
          onLoanOpen={(then) => {
            latest.current++;
            shown.current = true;
            setFailed(false);
            setLoadedNow({ kind: "loan", opened: { then } });
          }}
          bets={<CardBetsWhenAny card={card} />}
        />
      ) : loaded.kind === "sold" ? (
        <Suspense fallback={<SoldSkeleton lines={loaded.received === undefined ? 1 : 3} />}>
          <SoldView
            card={card}
            name={loaded.name}
            imageUrl={loaded.imageUrl}
            received={loaded.received}
            receipt={loaded.signature ? { signature: loaded.signature, network: NETWORK } : undefined}
          >
            <CardBetsWhenAny card={card} />
            <CardData card={card} />
          </SoldView>
        </Suspense>
      ) : (
        <Suspense fallback={<CardScreenSkeleton label="Opening your Card" />}>
          <LoanView card={card} opened={loaded?.kind === "loan" ? loaded.opened : undefined} />
        </Suspense>
      )}
      {loaded?.kind === "other" ? <CardData card={card} /> : null}
    </div>
  );
}
