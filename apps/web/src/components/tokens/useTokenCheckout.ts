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
import { openingStep, type ShelfStep, shelfStep } from "@/lib/checkout/shelfStep";
import type { JourneyScreen } from "@/lib/checkout/tokenJourney";
import { NETWORKS } from "@/lib/config";
import { buybackRead } from "@/lib/data/cards";
import { checkoutInputRead, tokenCheckoutRead } from "@/lib/data/checkout";
import { walletChanged } from "@/lib/data/client";
import { packListRead, usePackList } from "@/lib/data/packs";
import { canRetryTokenRead, tokenPacksRead } from "@/lib/data/tokenPacks";
import { usdcRead, useUsdcBalance } from "@/lib/data/wallet";
import { PackStillOpening, ripPack, STILL_OPENING } from "@/lib/flow";
import { keepRipped } from "@/lib/keepRipped";
import type { Pack } from "@/lib/packs";
import { ripAction, shortHint } from "@/lib/ripAction";
import { packTerms } from "@/lib/ripAgain";
import type { Published, Source } from "@/lib/tokenPack/community";
import { WSOL_MINT } from "@/lib/tokenVerdict";
import { type RipController, useRip } from "../RipProvider";
import { useTokenPay } from "../TokenPaySheet";
import { useWallet } from "../WalletContext";
import { NO_SECRET, SWAPS, useCheckoutChoices } from "./useCheckoutChoices";

const soldOutPack = (pack: Pack) =>
  pack.tiers.some((tier) => tier.odds > 0 && tier.stock !== undefined && tier.stock <= 0);
const CHECKING_SWAP = "Checking your last swap. No new payment is needed yet.";
const BALANCE_UNREAD =
  "Kasor can't read your USDC balance right now. Check your connection, then tap Rip again.";
const NOT_OFFERED =
  "This Pack can't be bought for this token right now. Pick another from the token's Packs.";

const neverChanges = () => () => {};
const OPENING = "Your Pack is paid for and opening. Your Card shows here once it lands.";
/** How long the token page waits over a paid Pack from its address: as long as a Rip follows its purchase. */
const WAIT_MS = 240_000;

/** Where the shelf keeps its checkout: the address that resumes it, and what a delivered Card does. */
export type CheckoutPlace = {
  /** Puts the opened checkout in the address, so a reload resumes the same Purchase. */
  resumeAt: (id: string) => void;
  /** Called once the Card is delivered, to go to the Card's screen; the rip's layer stays over the page meanwhile. */
  land: (id: string, card: string) => void;
  /** The pack the tear starts from. */
  from: () => HTMLElement | undefined;
  /** The carousel's own art, so the tear plays with the pouch and seal on screen. */
  art: { sealPath?: string; sealImage?: string; sealName?: string; pouchArt?: string };
};

/**
 * One token checkout's payment on the token page's shelf: opens it on the first Rip and pays (in USDC or a token the
 * Player holds), or waits in place for a paid one from the address. The Card's screen takes it from there.
 */
export function useTokenCheckout({
  mint: requestedMint,
  code: requestedCode,
  community,
  session: initialId,
  place,
}: {
  mint: string;
  code: string;
  community?: { page: Published; source: Source };
  /** The checkout named in the address on arrival. */
  session?: string;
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
  /** The rip's wait over this page for a paid checkout from the address: it plays the tear once the Card is known. */
  const waiting = useRef<RipController>(undefined);
  /** The stage the wait over this page shows. */
  const waitStage = useRef<"confirming" | "opening">(undefined);
  const after = useCheckoutChoices({
    id,
    expected: destinationOf(requestedMint),
    pollOpened: stillOpening,
    // This page reads the token's Packs itself, below.
    readToken: false,
  });
  const { read, session, secret, busy, setBusy, notice, setNotice, put, fail } = after;
  const { requireWallet, checkedWallet } = after;
  const mint = session ? (session.destination ?? NETWORKS.mainnet.usdcMint) : requestedMint;
  const code = session?.pack?.code ?? session?.confirming?.code ?? requestedCode;
  const options = tokenPacksRead(mint);
  const token = useQuery({
    ...options,
    // The comparison refreshes as routes change. Refresh the limit that governs it while choosing payment.
    refetchInterval: !session || session.state === "opened" ? options.refetchInterval : false,
  });
  const pack = packList.packs?.find((p) => p.code === code);
  const mismatched = !!token.data && token.data.token?.mint !== mint;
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
  // The shelf hands its art over: the tear plays with the pouch and seal already on screen.
  const { sealPath, sealImage, sealName, pouchArt } = place.art;
  /** The rip's layer for this checkout, as the shelf draws it, landing on the Card's screen. */
  const scene = (stage?: "confirming" | "opening") => ({
    stage,
    pouchArt,
    sealPath,
    sealImage,
    sealName,
    destination: destinationOf(mint) ?? undefined,
    walletName: wallet?.name,
    stayOnPage: false,
  });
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
      ...scene(),
      walletName: checkedWallet.name,
      from: place.from(),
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
        keepRipped(reveal, checkedWallet.address);
        rip.deliver(reveal, () => place.land(s.id, reveal.card.address));
        return true;
      })
      .catch((error: unknown) => {
        ripping.current = false;
        rip.fail();
        if (error instanceof PackStillOpening) {
          setStillOpening(true);
          setNotice(error.message);
        } else fail(error);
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
      onlyMint: mint,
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

  /** Shows the rip's wait over the page for this paid checkout, until its Pack opens or the checkout ends. */
  const waitHere = () => {
    if (waiting.current || !session) return;
    const step = openingStep(session);
    if (step.kind !== "stage") return;
    tried.current = true;
    // A Pack no longer listed has no art to wait with: the shelf says it is opening and moves on once it has.
    if (!pack) return setNotice(OPENING);
    ripping.current = true;
    const rip = ripper.begin(pack, { ...scene(step.stage), session: session.id });
    waiting.current = rip;
    waitStage.current = step.stage;
    // As long as a Rip here follows its purchase; then the wait closes and the shelf says the Pack is still opening.
    setTimeout(() => {
      if (waiting.current !== rip) return;
      waiting.current = undefined;
      ripping.current = false;
      rip.fail();
      setNotice(STILL_OPENING);
    }, WAIT_MS);
  };
  useEffect(() => {
    const rip = waiting.current;
    if (!rip || !session) return;
    const step = openingStep(session);
    if (step.kind === "stage") {
      if (waitStage.current !== step.stage) rip.setStage(step.stage);
      waitStage.current = step.stage;
      return;
    }
    waiting.current = undefined;
    if (step.kind === "ended") {
      ripping.current = false;
      return rip.fail(step.message);
    }
    const card = {
      ...step.card,
      imageUrl: step.card.imageUrl ?? undefined,
      insuredValue: undefined,
      rarity: undefined,
    };
    const land = () => rip.deliver({ card }, () => place.land(session.id, card.address));
    // The Card's screen treats it as just ripped, as after a Rip on this page: it waits for the chain to catch up.
    void data
      .fetchQuery(buybackRead(card.address))
      .then((buyback) => {
        if (!buyback?.available) return;
        keepRipped(
          {
            card,
            buyback: buyback.price,
            buybackEndsAt: buyback.expiresAt,
            packType: code,
            paymentSignature: session.pack?.signature ?? "",
            purchaseId: "",
          },
          session.wallet,
        );
      })
      .catch(() => undefined)
      .finally(land);
  }, [session, code, data, place.land]);

  /** Forgets this page's checkout, so the next Rip opens a fresh one. */
  const forget = () => {
    setId(undefined);
    setStillOpening(false);
    after.forget();
  };

  /** Short of USDC: the token sheet, limited to this token and USDC. */
  const payWithToken = () => {
    if (!wallet) return openConnect();
    if (!swapsLive || !pack || busy || inputPending || input.data === "swapped") return;
    setBusy("checking");
    setNotice(undefined);
    const due = packTerms(pack).price;
    void prepare(due, "input")
      .then(({ whole }) => tokenPay.show(due, { prefer: community?.page.draft.prefer || undefined, whole }))
      .catch(fail)
      .finally(() => setBusy(undefined));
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
    swaps: SWAPS && token.data?.swapsLive !== false && destinationOf(mint) !== null,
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
    if (action.offer) return payWithToken();
    if (action.note) return;
    void ripNow();
  };

  useEffect(() => {
    if (!queued || notReady) return;
    setQueued(false);
    rip();
  });

  return {
    id,
    session,
    /** This page's own refusal or failure. */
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
    waitHere,
    forget,
    /** The Pack is offered for this token with a limit, and why. */
    limited: offer?.eligibility.state === "limited" ? offer.eligibility : undefined,
    tokenPaySheet: !wrongWallet && screen.kind === "pay" ? tokenPay.sheet : null,
  };
}
