"use client";

import { type Address, address } from "@solana/kit";
import { useRouter, useSearchParams, useSelectedLayoutSegment } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchBuyback, isMine, packOf, stashedReveal } from "@/lib/cardData";
import { NETWORK } from "@/lib/config";
import type { Reveal } from "@/lib/flow";
import { browserStore, soldRecord } from "@/lib/history";
import { isJustRipped } from "@/lib/justRipped";
import type { LoanRef } from "@/lib/loanRef";
import { fetchLoanForCard } from "@/lib/loans";
import { formatUsdc } from "@/lib/money";
import { claimPress, type Press, peekPress } from "@/lib/packSplit/seatPress";
import { type Position, remembered } from "@/lib/pm/position";
import { useSettlePending } from "@/lib/pm/useSettlePending";
import { readMayLand } from "@/lib/readLanding";
import { ripMark } from "@/lib/ripTiming";
import { CARDS, cardPath } from "@/lib/routes";
import { useScrollTopOnChange } from "@/lib/scrollTop";
import { readSalePayout } from "@/lib/soldOnChain";
import { parseTicketSelection } from "@/lib/ticketAddress";
import { fetchCardInfo } from "@/lib/useYours";
import { startWait } from "@/lib/wait";
import { CardBets } from "./BetReceipt";
import { Button } from "./Button";
import { CardData } from "./CardData";
import { CardWait } from "./CardWait";
import { LoanView } from "./LoanView";
import { OwnedCard } from "./OwnedCard";
import { SiteHeader } from "./SiteHeader";
import { CardScreenSkeleton, SoldSkeleton } from "./Skeletons";
import { SoldView } from "./SoldView";
import { useWallet } from "./WalletContext";

type Loaded =
  /** `opened`: the Loan has just paid out on this screen, so a read that does not find it yet is a node catching up. */
  | { kind: "loan"; opened?: { then?: "repay" | "giveup" } }
  | {
      kind: "owned";
      reveal: Reveal;
      resume: boolean;
      borrowable: boolean;
      /** A bet kept pending for the deposited Loan: its Draw may yet land, and the chain settles it. */
      kept?: { ref: LoanRef; position: Position };
    }
  | { kind: "sold"; name: string; imageUrl?: string; received?: bigint; signature?: string }
  | { kind: "other" };

/**
 * One address per Card, `/cards/<card>`: a Card with a Loan shows the live Card, a Card the wallet holds shows its
 * slab, Buyback Price and the choices, and anything else (sold, returned, not yours) shows what happened.
 */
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
        // ticket 77: Borrow & take lands straight on the borrow's wait; the Card's screen and its seat ticket load beneath and
        // take over (the same wait) once the borrow starts, or show themselves when it cannot
        <CardWait
          arrival
          state={startWait(false)}
          kind="seat"
          amount={formatUsdc(press.price)}
          walletName={wallet?.name ?? ""}
          card={{ address: card, imageUrl: press.imageUrl, name: press.name }}
          actions={[]}
        />
      ) : null}
    </>
  );
}

/** How long the arrival's wait looks for the borrow's own wait before it lets the screen beneath show (a ticket, say). */
const NO_WAIT_MS = 400;
/** The longest the arrival's wait stays over a borrow's wait whose picture is still loading. */
const HAND_OVER_LIMIT_MS = 3_000;

/** The borrow's own wait, ready to take over: faded in, and its Card's picture drawn. */
function borrowWaitReady(): boolean | undefined {
  const real = document.querySelector<HTMLElement>(".card-wait:not(.arrival)");
  if (!real) return undefined;
  // fully opaque (a fade that has not started yet shows no running animation, so the opacity itself is read)
  const faded =
    getComputedStyle(real).opacity === "1" && real.getAnimations().every((a) => a.playState === "finished");
  const picture = real.querySelector("img");
  return faded && (!picture || (picture.complete && picture.naturalWidth > 0));
}

/**
 * Ticket 77: the split screen's Borrow & take, claimed the moment this screen arrives (outside the per-wallet screen, which a
 * restoring wallet mounts again), so leaving forgets it and only this arrival presses the seat ticket.
 */
function useArrivalPress(card: string): [Press | undefined, () => void] {
  const trade = useSelectedLayoutSegment() === "trade";
  const query = useSearchParams();
  const claimed = useRef(false);
  const selectionNow = () => (trade ? parseTicketSelection(query) : undefined);
  // read (not taken) for the first frame, so the wait is on screen from the start; the effect below takes it
  const [press, setPress] = useState<Press | undefined>(() => {
    const s = selectionNow();
    return s?.tab === "seat" ? peekPress(card, s) : undefined;
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: claimed once, on arrival
  useEffect(() => {
    if (claimed.current) return;
    claimed.current = true;
    const selection = selectionNow();
    const taken = selection?.tab === "seat" ? claimPress(card, selection) : undefined;
    setPress(taken);
    if (!taken) return;
    // the borrow's own wait is see-through, and the Card's screen beneath it changes as the borrow starts: after Borrow &
    // take, nothing beneath it is the Player's to see, so the wait stays solid until this screen goes
    document.body.classList.add("borrow-arrived");
    return () => document.body.classList.remove("borrow-arrived");
  }, []);
  // The arrival's wait stands above the borrow's own and goes only once that one has faded in with its Card drawn beneath
  // it: the two are the same picture, so the swap shows nothing. With no borrow's wait (the ticket shows why), it goes soon.
  const used = useCallback(() => {
    const from = performance.now();
    let readyFrames = 0;
    const look = () => {
      const ready = borrowWaitReady();
      const waited = performance.now() - from;
      // ready on two frames running: the first may be read before the fade has begun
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
  // a press that this screen will not hand to a seat ticket (the Card is not the viewer's to borrow against here) is let go
  useEffect(() => {
    if (pressedAt !== undefined && loaded && (loaded.kind !== "owned" || !trade)) onPressUsed();
  }, [pressedAt, loaded, trade, onPressUsed]);
  useScrollTopOnChange(loaded?.kind);
  const [failed, setFailed] = useState(false);

  const latest = useRef(0);
  /** A borrow's wait is on the stage: it ends by its own hand-over, not by a read. */
  const waiting = useRef(false);
  /** The screen is showing the Card from what the rip knew; a read that fails must not take it away. */
  const fromRip = useRef(false);
  /** Something is on screen already: a later read that fails (the Solana network busy) leaves it there. */
  const shown = useRef(false);
  /**
   * The Loan number a borrow and bet just drew: a read that still finds that Loan only deposited is a node catching up, asked
   * again. A read that finds it drawn, closed, or another Loan ends the expectation.
   */
  const drawnExpected = useRef<bigint | undefined>(undefined);
  const readAgain = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const load = useCallback(async () => {
    const ticket = ++latest.current; // a slower, older read must not replace a newer one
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
      } catch {
        // asked again below
      }
    }
    if (ticket === latest.current && !fromRip.current && !shown.current) setFailed(true);

    async function read() {
      const cardAddress = address(card);
      // The three reads do not depend on each other, so they start together; a Drawn Loan answers without the other two.
      const infoRead = fetchCardInfo(cardAddress, viewer ? address(viewer) : undefined);
      const buybackRead = fetchBuyback(card);
      infoRead.catch(() => undefined);
      buybackRead.catch(() => undefined);
      const loan = await fetchLoanForCard(cardAddress);
      const lagging = loan?.state === "deposited" && loan.loanNumber === drawnExpected.current;
      if (!lagging) drawnExpected.current = undefined;
      if (loan?.state === "drawn") return setLoaded({ kind: "loan" });
      if (lagging) throw new Error("the chain has not caught up with the borrow and bet");
      const [info, buyback] = await Promise.all([infoRead, buybackRead]);
      const stashed = stashedReveal(card);
      // A Card of a kind we cannot read has no owner here: the Reveal kept after the rip says it is the Player's.
      const mine = isMine({ loan, info, stashed: stashed !== undefined, viewer });
      if (!mine || !buyback?.available) {
        // Straight after a rip a node that has not caught up yet can still show the Card with the machine: ask again
        // rather than take the Card's screen away, and keep what the rip knew if the reads never agree.
        if (fromRip.current) throw new Error("the chain has not caught up with the rip");
        // Sold from this browser: the record says what was received. Otherwise the loan view says what it can.
        const sale = viewer ? soldRecord(browserStore(), viewer, card) : undefined;
        // A sale that repaid a Loan is read from the chain: its share may be waiting in Collect, which the record does not know.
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

  // A tab closed between signing and sending a bet's Draw comes back here with the Card deposited: the chain settles the bet,
  // and a Draw that landed reads the Card again, as an open Loan.
  const kept = loaded?.kind === "owned" ? loaded.kept : undefined;
  useSettlePending(kept?.ref, kept?.position, (next) => {
    // a bet that landed drew the Loan: the Card is read until the chain shows that Loan drawn (or closed, or replaced), so
    // Borrow is never offered on a drawn Loan; after ten tries it shows what the chain says
    drawnExpected.current = next?.signature !== undefined ? kept?.ref.loanNumber : undefined;
    const readUntilDrawn = async (left: number) => {
      if (left === 0) drawnExpected.current = undefined;
      await load();
      if (drawnExpected.current !== undefined)
        readAgain.current = setTimeout(() => void readUntilDrawn(left - 1), 3_000);
    };
    void readUntilDrawn(10);
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: the reads still waiting for this Card stop when it changes or the screen closes
  useEffect(
    () => () => {
      clearTimeout(readAgain.current);
      drawnExpected.current = undefined;
    },
    [card],
  );

  // A direct ticket always waits for a chain read, even if the rip left a cached Reveal.
  const initialTrade = useRef(trade);
  useEffect(() => {
    if (restoring) return;
    // Straight after a rip the Card's screen opens on what the rip already knows (its name, image, Buyback Price and window,
    // from Collector Crypt's own answers a moment ago), so the pack can land on it at once; the chain is read behind it and
    // corrects the screen if anything differs. Every other visit reads the chain first. Borrowing and selling check the Card
    // again themselves before anything is signed.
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

  // A Card this browser saw sold opens on the sold screen's shape while the chain is read.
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
        // nothing is offered for a Card whose signed borrow and bet may still land: it becomes an open Loan or the Card again
        <CardScreenSkeleton label="Checking your borrow and bet with Solana" />
      ) : loaded.kind === "owned" ? (
        <OwnedCard
          checkingTicket={trade && (!lastTrade.current || !checkedForTicket)}
          selection={trade ? parseTicketSelection(query) : undefined}
          pressedAt={pressedAt}
          onPressUsed={onPressUsed}
          reveal={loaded.reveal}
          resume={loaded.resume}
          borrowable={loaded.borrowable}
          onChanged={() => load()}
          onWaiting={(on) => {
            waiting.current = on;
          }}
          onLoanOpen={(then) => {
            latest.current++; // a read still under way saw the Card before the Loan: it must not land
            shown.current = true;
            setFailed(false);
            setLoadedNow({ kind: "loan", opened: { then } });
          }}
          bets={<CardBets card={card} />}
        />
      ) : loaded.kind === "sold" ? (
        <SoldView
          card={card}
          name={loaded.name}
          imageUrl={loaded.imageUrl}
          received={loaded.received}
          receipt={loaded.signature ? { signature: loaded.signature, network: NETWORK } : undefined}
        >
          <CardBets card={card} />
          <CardData card={card} />
        </SoldView>
      ) : (
        <LoanView card={card} opened={loaded?.kind === "loan" ? loaded.opened : undefined} />
      )}
      {loaded?.kind === "other" ? <CardData card={card} /> : null}
    </div>
  );
}
