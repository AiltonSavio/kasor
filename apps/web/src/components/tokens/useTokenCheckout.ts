"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { BulkBuyback } from "@/lib/cards";
import { definitelyNotLanded, NotSent, sendAndConfirm, transactionSignature } from "@/lib/chain";
import { CheckoutRefused, tokenCheckoutApi } from "@/lib/checkout/api";
import { inputPayment } from "@/lib/checkout/inputPayment";
import { CHANGED, checkPayment, destinationOf } from "@/lib/checkout/payment";
import { checkoutSecrets } from "@/lib/checkout/secrets";
import type { PublicSessionView } from "@/lib/checkout/session";
import { type ShelfStep, shelfStep } from "@/lib/checkout/shelfStep";
import type { JourneyScreen } from "@/lib/checkout/tokenJourney";
import { NETWORKS } from "@/lib/config";
import { buybackRead } from "@/lib/data/cards";
import { checkoutInputRead, tokenCheckoutRead } from "@/lib/data/checkout";
import { walletChanged } from "@/lib/data/client";
import { packListRead, usePackList } from "@/lib/data/packs";
import { canRetryTokenRead, tokenPacksRead } from "@/lib/data/tokenPacks";
import { usdcRead, useUsdcBalance } from "@/lib/data/wallet";
import { PackStillOpening, type Reveal, ripPack } from "@/lib/flow";
import { keepRipped } from "@/lib/keepRipped";
import type { Pack } from "@/lib/packs";
import { ripAction, shortHint } from "@/lib/ripAction";
import { packTerms } from "@/lib/ripAgain";
import { tokenSeal } from "@/lib/tokenMedallion";
import type { Published, Source } from "@/lib/tokenPack/community";
import { WSOL_MINT } from "@/lib/tokenVerdict";
import { useRip } from "../RipProvider";
import { useTokenPay } from "../TokenPaySheet";
import { useWallet } from "../WalletContext";
import type { TokenCheckoutProps, TokenMoves } from "./TokenCheckoutView";
import { NO_SECRET, SWAPS, useCheckoutChoices } from "./useCheckoutChoices";
import { usePouch } from "./usePouch";

const soldOutPack = (pack: Pack) =>
  pack.tiers.some((tier) => tier.odds > 0 && tier.stock !== undefined && tier.stock <= 0);
const CHECKING_SWAP = "Checking your last swap. No new payment is needed yet.";
const BALANCE_UNREAD =
  "Kasor can't read your USDC balance right now. Check your connection, then tap Rip again.";
const NOT_OFFERED =
  "This Pack can't be bought for this token right now. Pick another from the token's Packs.";

const neverChanges = () => () => {};

/** Where one surface keeps its checkout: the address that resumes it, and what a delivered Card does. */
export type CheckoutPlace = {
  /** Puts the opened checkout in the address, so a reload resumes the same Purchase. */
  resumeAt: (id: string) => void;
  /** Called once the Card is delivered, to go to the Card's screen; the rip's layer stays over the page meanwhile. */
  land?: (id: string, reveal: Reveal) => void;
  /** The pack the tear starts from, on a page that draws one. */
  from?: () => HTMLElement | undefined;
  /** The carousel's own art, so the tear plays with the pouch and seal on screen. */
  art?: { sealPath?: string; sealImage?: string; pouchArt?: string };
};

/**
 * One token checkout's state and moves: opens it on the first Rip, pays (in USDC or a token the Player holds), then
 * keeps, or sells and swaps into her token. The token page's shelf and the checkout page both run on it.
 */
export function useTokenCheckout({
  mint: requestedMint,
  code: requestedCode,
  community,
  session: initialId,
  fromToken,
  place,
}: {
  mint: string;
  code: string;
  community?: { page: Published; source: Source };
  /** The checkout named in the address on arrival. */
  session?: string;
  /** Opened from the token's own page: payment is limited to that token and USDC. */
  fromToken: boolean;
  place: CheckoutPlace;
}) {
  const data = useQueryClient();
  const ripper = useRip();
  const { wallet, openConnect, starterOnItsWay, starterRefusal } = useWallet();
  const packList = usePackList(undefined, { live: true });
  const { balance, failed: balanceFailed } = useUsdcBalance(wallet?.address);
  const hydrated = useSyncExternalStore(
    neverChanges,
    () => true,
    () => false,
  );
  const [id, setId] = useState(initialId);
  const [stillOpening, setStillOpening] = useState(false);
  /** A Rip tapped before the token's Pack check came in: it runs once the check is in. */
  const [queued, setQueued] = useState(false);
  /** A Rip met a refusal or an unread balance, and is reading it again before it answers. */
  const [rechecking, setRechecking] = useState(false);
  /** What the last Rip read again: a second Rip on the same answer shows it instead of reading a third time. */
  const askedAgain = useRef<"report" | "balance">(undefined);
  /** A rip runs on this page: its own landing moves on, not the resume of a settling checkout. */
  const ripping = useRef(false);
  /** A Rip was tried on this page, whatever came of it. */
  const tried = useRef(false);
  const after = useCheckoutChoices({
    id,
    expected: destinationOf(requestedMint),
    pollOpened: stillOpening,
    // This page reads the token's Packs itself, below.
    readToken: false,
  });
  const { read, session, secret, deciding, busy, setBusy, notice, setNotice, put, fail } = after;
  const { requireWallet, checkedWallet } = after;
  // A recovery link from Your Cards has only a session ID. Its recorded source survives a reload.
  const automatic = !!community || !id || session?.source !== undefined || fromToken;
  const mint = session ? (session.destination ?? NETWORKS.mainnet.usdcMint) : requestedMint;
  const code = session?.pack?.code ?? session?.confirming?.code ?? requestedCode;
  const options = tokenPacksRead(mint);
  const token = useQuery({
    ...options,
    // The comparison refreshes as routes change. Refresh the limit that governs it while choosing payment.
    refetchInterval: !session || session.state === "opened" ? options.refetchInterval : false,
  });
  const pack = packList.packs?.find((p) => p.code === code);
  const mismatched = automatic && !!token.data && token.data.token?.mint !== mint;
  const identity = mismatched ? undefined : token.data?.token;
  const offer = mismatched ? undefined : token.data?.packs?.find((p) => p.code === code);
  const swapsLive = SWAPS && token.data?.swapsLive === true;
  const input = useQuery({
    ...checkoutInputRead(id),
    enabled: SWAPS && !!id && session?.state === "opened",
  });
  const inputPending =
    SWAPS && !!id && (input.data === undefined || input.data === "pending" || input.isError);
  // A signature recovered after a reload never went through this page's sendAndConfirm.
  useEffect(() => {
    if (input.data === "swapped" && session?.state === "opened") void walletChanged(data, session.wallet);
  }, [data, input.data, session?.state, session?.wallet]);

  const { routeMismatch } = after;
  // A page that draws the pack itself hands its art over: the tear plays with the pouch and seal already on screen.
  // A creator's design keeps Kasor's seal, as the token's page does.
  const tokenMark = automatic && !place.art && !community;
  const seal = tokenSeal(tokenMark ? identity?.image : undefined);
  const ownPouch = usePouch(place.art ? undefined : pack, community?.page.draft);
  const sealPath = place.art ? place.art.sealPath : tokenMark ? seal.path : undefined;
  const sealImage = place.art ? place.art.sealImage : seal.image;
  const pouchArt = place.art ? place.art.pouchArt : ownPouch;
  /** Her checkout, opened the first time she pays: its secret stays on this device. */
  const opened = async (address: string): Promise<PublicSessionView> => {
    if (session) return data.fetchQuery({ ...tokenCheckoutRead(session.id), staleTime: 0 });
    if (id) throw new Error("Wait for your checkout to load.");
    const { session: fresh, secret } = await tokenCheckoutApi.open(
      community
        ? {
            wallet: address,
            page: community.page.id,
            revision: community.page.revision,
            source: community.source,
          }
        : {
            wallet: address,
            destination: destinationOf(mint),
          },
    );
    checkoutSecrets.keep(fresh.id, secret);
    put(fresh);
    setId(fresh.id);
    place.resumeAt(fresh.id);
    return fresh;
  };

  const prepare = async (cost: bigint, step: "input" | "payment") => {
    requireWallet();
    if (!wallet || !offer || routeMismatch) throw new Error(NOT_OFFERED);
    const liveTerms = async () => {
      const [report, catalogue, funds] = await Promise.all([
        data.fetchQuery({ ...tokenPacksRead(mint), staleTime: 0 }),
        data.fetchQuery({ ...packListRead(), staleTime: 0 }),
        data.fetchQuery({ ...usdcRead(wallet.address), staleTime: 0 }),
      ]);
      requireWallet();
      const listed = catalogue.find((p) => p.code === code);
      return {
        terms: listed && !soldOutPack(listed) ? packTerms(listed) : undefined,
        wallet: wallet.address,
        balance: funds,
        mint: report.token.mint,
        swaps: report.swapsLive,
        offer: report.packs.find((p) => p.code === code),
      };
    };
    const [s, fresh] = await Promise.all([opened(wallet.address), liveTerms()]);
    if (!checkoutSecrets.of(s.id) || s.kind !== "public" || s.destination !== destinationOf(mint))
      throw new Error(NO_SECRET);
    if (SWAPS) {
      const state = await data.fetchQuery(checkoutInputRead(s.id));
      if (state === "pending" || (step === "input" && state === "swapped"))
        throw new Error("Check your previous swap before paying.");
    }
    requireWallet();
    if (step === "input" && !swapsLive) throw new Error(CHANGED);
    const order = { session: s, cost, offer, mint, swaps: swapsLive, wallet: wallet.address };
    checkPayment(order, step === "payment" ? fresh : { ...fresh, balance: undefined });
    return {
      session: s,
      whole: fresh.balance >= cost,
      balance: fresh.balance,
      // Reservation can take longer than a price or a route stays valid.
      beforeSigning: async () => checkPayment(order, await liveTerms()),
    };
  };

  const ripNow = async (): Promise<boolean> => {
    if (!checkedWallet || !pack) return false;
    setNotice(undefined);
    setBusy("checking");
    let prepared: Awaited<ReturnType<typeof prepare>>;
    try {
      prepared = await prepare(packTerms(pack).price, "payment");
    } catch (error) {
      fail(error);
      setBusy(undefined);
      return false;
    }
    ripping.current = true;
    tried.current = true;
    const { session: s, beforeSigning } = prepared;
    const rip = ripper.begin(pack, {
      pouchArt,
      sealPath,
      sealImage,
      destination: destinationOf(mint) ?? undefined,
      walletName: checkedWallet.name,
      from: place.from?.(),
      // A surface that lands sends the Card to its own screen with the checkout; the checkout page draws it itself.
      stayOnPage: !place.land,
      session: s.id,
    });
    return ripPack(
      {
        ...checkedWallet,
        async signTransaction(transaction) {
          await beforeSigning();
          return checkedWallet.signTransaction(transaction);
        },
      },
      pack,
      (stage) => {
        if (stage === "confirming") put({ ...s, confirming: { code } });
        rip.setStage(stage);
      },
      { onCard: (c) => rip.expect(c), checkout: s },
    )
      .then((reveal) => {
        const priced: BulkBuyback = {
          available: true,
          price: reveal.buyback,
          expiresAt: reveal.buybackEndsAt,
        };
        data.setQueryData(buybackRead(reveal.card.address).queryKey, priced);
        if (place.land) keepRipped(reveal, checkedWallet.address);
        rip.deliver(reveal, () => place.land?.(s.id, reveal));
        return true;
      })
      .catch((error: unknown) => {
        ripping.current = false;
        rip.fail();
        if (error instanceof PackStillOpening) setStillOpening(true);
        else fail(error);
        return false;
      })
      .finally(async () => {
        void walletChanged(data, checkedWallet.address);
        await data.invalidateQueries({ queryKey: tokenCheckoutRead(s.id).queryKey });
        setBusy(undefined);
      });
  };

  const tokenPay = useTokenPay({
    purpose: "pack",
    wallet: checkedWallet,
    swaps: SWAPS,
    rip: ripNow,
    checkout: {
      onlyMint: automatic ? mint : undefined,
      outputSymbol: destinationOf(mint) ? identity?.symbol : undefined,
      async check(due, short) {
        if (!id || !pack || packTerms(pack).price !== due) throw new Error(CHANGED);
        const fresh = await prepare(due, "input");
        if (short !== (fresh.whole ? due : due - fresh.balance))
          throw new Error("Your USDC balance changed. Review the payment options again.");
      },
      async send(signed, height) {
        requireWallet();
        if (!id) throw new NotSent("Checkout unavailable");
        const payment = inputPayment(id);
        const signature = transactionSignature(signed);
        payment.start({ signature, lastValidBlockHeight: height });
        try {
          const sent = await sendAndConfirm(signed, height);
          payment.finish(signature, true);
          return sent;
        } catch (error) {
          if (error instanceof NotSent || definitelyNotLanded(error)) payment.finish(signature, false);
          throw error;
        } finally {
          void data.invalidateQueries({ queryKey: checkoutInputRead(id).queryKey });
        }
      },
    },
  });

  /** Forgets this page's checkout, so the next Rip opens a fresh one. */
  const forget = () => {
    setId(undefined);
    setStillOpening(false);
    after.forget();
  };

  const on: Omit<TokenMoves, "again"> = {
    connect: openConnect,
    pay: () => {
      if (busy || inputPending) return;
      void ripNow();
    },
    payWithToken: () => {
      if (!wallet) return openConnect();
      if (!swapsLive || !pack || busy || inputPending || input.data === "swapped") return;
      setBusy("checking");
      setNotice(undefined);
      const due = packTerms(pack).price;
      void prepare(due, "input")
        .then(({ whole }) => tokenPay.show(due, { prefer: community?.page.draft.prefer || undefined, whole }))
        .catch(fail)
        .finally(() => setBusy(undefined));
    },
    ...after.moves,
  };

  const { wrongWallet } = after;
  const soldOut = pack && soldOutPack(pack);
  const unavailable =
    mint === WSOL_MINT ||
    soldOut ||
    token.isError ||
    packList.failed ||
    (packList.packs && !pack) ||
    (token.data && (!offer || offer.eligibility.state === "unavailable"));
  // Before she pays there is no session: the pay step is drawn from the Pack alone. Everything here is this device's
  // (its wallet, its saved lists, its secret), so the server's HTML and the first client frame draw the loading step.
  const step: JourneyScreen = !hydrated ? { kind: "loading" } : id ? after.journey : { kind: "pay" };

  const screen: JourneyScreen =
    step.kind !== "pay"
      ? step
      : unavailable
        ? {
            kind: "failed",
            message: soldOut
              ? "This Pack is sold out."
              : mismatched
                ? "The checkout details do not match this mint. Reopen the Pack to try again."
                : token.isError && canRetryTokenRead(token.error)
                  ? "We couldn’t check this Pack. We’ll check again in a minute."
                  : offer?.eligibility.state === "unavailable"
                    ? offer.eligibility.reason
                    : mint === WSOL_MINT
                      ? "SOL is not offered as a sale destination yet. This checkout is unavailable."
                      : (token.data?.problem ?? NOT_OFFERED),
          }
        : !offer || !pack || (id && read.isFetching && !read.isFetchedAfterMount)
          ? { kind: "loading" }
          : step;

  // Short of USDC, a Rip opens the token sheet where swaps run and this checkout may take the token; elsewhere the
  // button says what she is short by and starts nothing. The old home's rule.
  const action = ripAction({
    price: pack?.price,
    hasWallet: !!wallet,
    balance,
    leaving: false,
    starterOnItsWay,
    // Until the token's report says otherwise, a mainnet Rip may still offer the sheet: it says Rip meanwhile.
    swaps: SWAPS && token.data?.swapsLive !== false && !(automatic && destinationOf(mint) === null),
  });
  // Whether she is short of USDC decides what a Rip does: it waits for her balance (a failed read is retried by the
  // payment's own check) and for the token's Pack check.
  const notReady =
    screen.kind === "loading" || rechecking || (!!wallet && balance === undefined && !balanceFailed);
  // A refusal from the token's Pack check may have cleared since it was read: a Rip asks again before showing it.
  const mayClear = step.kind === "pay" && !soldOut && !mismatched && mint !== WSOL_MINT;

  /** Reads `what` again and runs the Rip once it is back; false when this Rip already did, so it answers instead. */
  const askAgain = (what: "report" | "balance", read: () => Promise<unknown>) => {
    if (askedAgain.current === what) {
      askedAgain.current = undefined;
      return false;
    }
    askedAgain.current = what;
    setRechecking(true);
    void read().finally(() => {
      setRechecking(false);
      setQueued(true);
    });
    return true;
  };

  /** The token page's Rip: Connect without a wallet, the token sheet when short of USDC with swaps live, else pay. */
  const rip = () => {
    if (busy || rechecking || !pack) return;
    if (screen.kind === "failed") {
      if (mayClear && askAgain("report", () => token.refetch())) return;
      askedAgain.current = undefined;
      return setNotice(screen.message);
    }
    if (!wallet) return openConnect();
    if (inputPending) return setNotice(CHECKING_SWAP);
    if (notReady) return setQueued(true);
    // Her balance could not be read: read it again, and if it still can't be, say so rather than open a checkout.
    if (balance === undefined) {
      if (askAgain("balance", () => data.refetchQueries({ queryKey: usdcRead(wallet.address).queryKey })))
        return;
      return setNotice(BALANCE_UNREAD);
    }
    askedAgain.current = undefined;
    if (action.offer) return on.payWithToken();
    if (action.note) return;
    void ripNow();
  };

  useEffect(() => {
    if (!queued || notReady) return;
    setQueued(false);
    rip();
  });

  const { recover } = after;

  const view: Omit<TokenCheckoutProps, "on"> = {
    automatic,
    code,
    sealPath,
    sealImage,
    pouchArt,
    mint,
    token: identity,
    pack,
    screen,
    balance: wallet ? balance : undefined,
    walletName: wallet?.name,
    worth: after.worth,
    saleUnavailable: after.saleUnavailable,
    quote: after.quote,
    busy,
    notice: after.wrongWalletNotice
      ? after.wrongWalletNotice
      : inputPending && screen.kind === "pay"
        ? CHECKING_SWAP
        : (notice ??
          after.saleNotice ??
          (session && !secret && (deciding || screen.kind === "pay") ? NO_SECRET : undefined)),
    limited: offer?.eligibility.state === "limited" ? offer.eligibility : undefined,
    swapped: !wrongWallet && input.data === "swapped",
    paused: wrongWallet !== undefined || (screen.kind === "pay" && (inputPending || (!!id && !secret))),
    stillOpening,
    swapsLive: screen.kind === "pay" ? swapsLive : SWAPS,
    tokenSale: after.tokenSale,
    soldFor: after.chosen,
  };

  return {
    id,
    session,
    screen,
    view,
    on,
    /** This page's own refusal or failure, for a surface that draws no checkout steps. */
    notice,
    busy,
    /** A Rip is being checked or waits for the Pack check: the button shows it is working. */
    pending: busy === "checking" || queued || rechecking,
    /** The Rip button's words, and why it is off: short of USDC with no token sheet, or starter funds on their way. */
    ripButton: {
      label: action.label,
      disabled: !!action.note && !action.offer,
      hint:
        action.note === "short" && !action.offer && pack
          ? shortHint({ price: pack.price, balance, starterRefusal })
          : undefined,
    },

    rip,
    /** What the token page does with this checkout, given whether another tab holds it. */
    onShelf: (heldElsewhere: boolean | undefined): ShelfStep =>
      shelfStep({
        session,
        refused:
          !session &&
          read.error instanceof CheckoutRefused &&
          read.error.status < 500 &&
          read.error.status !== 408 &&
          read.error.status !== 429,
        heldElsewhere,
        holdsSecret: secret !== undefined,
        wallet: wallet?.address,
        ripping: ripping.current,
        tried: tried.current,
      }),
    forget,
    recover,
    tokenPaySheet: !wrongWallet && screen.kind === "pay" ? tokenPay.sheet : null,
  };
}
