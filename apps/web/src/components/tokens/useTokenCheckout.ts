"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { shortAddress } from "@/lib/accountMenu";
import type { BulkBuyback } from "@/lib/cards";
import { definitelyNotLanded, NotSent, sendAndConfirm, transactionSignature } from "@/lib/chain";
import { CheckoutRefused, type IssuedSwap, tokenCheckoutApi } from "@/lib/checkout/api";
import { inputPayment } from "@/lib/checkout/inputPayment";
import { checkoutError } from "@/lib/checkout/offer";
import { CHANGED, checkPayment, destinationOf } from "@/lib/checkout/payment";
import { checkoutSaleAttempts, checkoutSecrets } from "@/lib/checkout/secrets";
import type { CheckoutCard, PublicSessionView } from "@/lib/checkout/session";
import { type ShelfStep, shelfStep } from "@/lib/checkout/shelfStep";
import { type JourneyScreen, journeyScreen } from "@/lib/checkout/tokenJourney";
import { NETWORK, NETWORKS } from "@/lib/config";
import { buybackRead, cardInfoRead } from "@/lib/data/cards";
import {
  checkoutDepositRead,
  checkoutInputRead,
  tokenCheckoutRead,
  tokenCheckoutSettling,
} from "@/lib/data/checkout";
import { SHOWN_FOR, walletChanged } from "@/lib/data/client";
import { signedAction } from "@/lib/data/community";
import { packListRead, usePackList } from "@/lib/data/packs";
import { canRetryTokenRead, tokenPacksRead } from "@/lib/data/tokenPacks";
import { usdcRead, useUsdcBalance } from "@/lib/data/wallet";
import { PackStillOpening, type Reveal, ripPack, sellCard } from "@/lib/flow";
import { browserStore, recordSold, soldRecord } from "@/lib/history";
import type { Pack } from "@/lib/packs";
import { ripAction, shortHint } from "@/lib/ripAction";
import { packTerms } from "@/lib/ripAgain";
import { walletDeclined } from "@/lib/rpcRetry";
import type { Published, Source } from "@/lib/tokenPack/community";
import { swapsOn } from "@/lib/tokenSwap";
import { WSOL_MINT } from "@/lib/tokenVerdict";
import { useRip } from "../RipProvider";
import { useTokenPay } from "../TokenPaySheet";
import { useWallet } from "../WalletContext";
import type { Busy, TokenCheckoutProps, TokenMoves } from "./TokenCheckoutView";
import { usePouch } from "./usePouch";
import { useTokenSeal } from "./useTokenSeal";

const soldOutPack = (pack: Pack) =>
  pack.tiers.some((tier) => tier.odds > 0 && tier.stock !== undefined && tier.stock <= 0);
const SWAPS = swapsOn(NETWORK);
const SWAP_DECLINED = "You declined in your wallet. Your USDC is still in it.";
const CHECKING_SWAP = "Checking your last swap. No new payment is needed yet.";
const NO_SECRET = "Connect the original wallet and sign a message to resume here.";
const BALANCE_UNREAD =
  "Kasor can't read your USDC balance right now. Check your connection, then tap Rip again.";
const NOT_OFFERED =
  "This Pack can't be bought for this token right now. Pick another from the token's Packs.";

function canChoose(
  session: PublicSessionView | undefined,
): session is PublicSessionView & { card: CheckoutCard } {
  return session?.state === "revealed" && !session.salePending && !!session.card;
}

const neverChanges = () => () => {};

/** Where one surface keeps its checkout: the address that resumes it, and what a delivered Card does. */
export type CheckoutPlace = {
  /** Puts the opened checkout in the address, so a reload resumes the same Purchase. */
  resumeAt: (id: string) => void;
  /** Called once the Card is delivered; the rip's layer stays over the page meanwhile. */
  land?: (id: string, reveal: Reveal) => void;
  /** The pack the tear starts from, on a page that draws one. */
  from?: () => HTMLElement | undefined;
  /** The carousel's own art, so the tear plays with the pouch and seal on screen. */
  art?: { sealPath?: string; pouchArt?: string };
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
  const current = useRef(wallet);
  useLayoutEffect(() => {
    current.current = wallet;
    return () => {
      current.current = undefined;
    };
  }, [wallet]);
  const connected = () => wallet && current.current === wallet && wallet.isCurrent?.() !== false;
  const requireWallet = () => {
    if (!connected()) throw new Error(`Reconnect the original wallet on Solana ${NETWORK} to continue.`);
  };
  const checkedWallet = wallet && {
    ...wallet,
    async signTransaction(transaction: Uint8Array) {
      requireWallet();
      const signed = await wallet.signTransaction(transaction);
      requireWallet();
      return signed;
    },
  };
  const { balance, failed: balanceFailed } = useUsdcBalance(wallet?.address);
  const hydrated = useSyncExternalStore(
    neverChanges,
    () => true,
    () => false,
  );
  const [id, setId] = useState(initialId);
  const [restored, setRestored] = useState<string>();
  const [busy, setBusy] = useState<Busy>();
  const [notice, setNotice] = useState<string>();
  const [stillOpening, setStillOpening] = useState(false);
  const [quote, setQuote] = useState<IssuedSwap & { expires: number }>();
  const [seconds, setSeconds] = useState(0);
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
  useEffect(() => {
    if (!quote) return;
    const tick = () => {
      const left = Math.ceil((quote.expires - Date.now()) / 1000);
      if (left <= 0) {
        setQuote(undefined);
        setNotice("Quote expired. Get a fresh quote before approving.");
      } else setSeconds(left);
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [quote]);

  const read = useQuery({
    ...tokenCheckoutRead(id),
    refetchInterval: (q) =>
      tokenCheckoutSettling(q.state.data) || (stillOpening && q.state.data?.state === "opened")
        ? SHOWN_FOR.checkoutSettling
        : false,
  });
  const session = read.data;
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

  const routeMismatch =
    session &&
    (session.kind !== "public" ||
      (session.state === "opened" &&
        !session.confirming &&
        session.destination !== destinationOf(requestedMint)));
  // A page that draws the pack itself hands its art over: the tear plays with the pouch and seal already on screen.
  const seal = useTokenSeal(automatic && !place.art ? identity?.image : undefined);
  const ownPouch = usePouch(place.art ? undefined : pack, community?.page.draft);
  const sealPath = place.art ? place.art.sealPath : automatic ? seal.path : undefined;
  const pouchArt = place.art ? place.art.pouchArt : ownPouch;
  const secret = id ? (restored ?? checkoutSecrets.of(id)) : undefined;
  const card = session?.card;

  const deciding = canChoose(session);
  const ownership = useQuery({
    ...cardInfoRead(card?.address ?? "", session?.wallet),
    enabled: deciding && !!secret,
    staleTime: 0,
    refetchInterval: (q) => (q.state.data?.owner && !q.state.error ? false : SHOWN_FOR.checkoutSettling),
  });
  const owner = ownership.isFetching || ownership.isError ? undefined : ownership.data?.owner;
  const held = deciding && owner === session.wallet;
  const previous = id && checkoutSaleAttempts.of(id);
  const saleNotice =
    deciding && secret
      ? !owner
        ? "Checking Card ownership…"
        : !held
          ? "This Card is no longer in this wallet. Check its latest transfer before continuing."
          : previous
            ? "Sale failed. The Card is still in your wallet."
            : undefined
      : undefined;

  useEffect(() => {
    if (session?.salePending) {
      checkoutSaleAttempts.keep(session.id, session.salePending);
      setNotice(undefined);
    }
    if (session?.state === "sold" || session?.state === "kept") checkoutSaleAttempts.forget(session.id);
  }, [session]);

  // Only the server's finalized receipt belongs in Your Cards, including after a reload.
  useEffect(() => {
    if (!session?.sale || !card || session.wallet !== wallet?.address) return;
    const store = browserStore();
    const prior = soldRecord(store, session.wallet, card.address);
    if (prior?.signature === session.sale.signature && prior.refund === session.sale.amount) return;
    recordSold(store, session.wallet, {
      card: card.address,
      name: card.name,
      imageUrl: card.imageUrl ?? undefined,
      at: prior?.signature === session.sale.signature ? prior.at : Date.now(),
      signature: session.sale.signature,
      refund: session.sale.amount,
    });
    void walletChanged(data, session.wallet);
  }, [session, card, wallet?.address, data]);

  const price = useQuery({
    ...buybackRead(card?.address ?? ""),
    enabled: !!card && (deciding || session?.state === "kept"),
    refetchInterval: (q) =>
      q.state.data === null || q.state.error || q.state.data?.available === false
        ? SHOWN_FOR.buybackWaiting
        : false,
  });
  const buyback = !price.isError && price.data?.available ? price.data.price : undefined;
  const worth = useQuery({
    ...checkoutDepositRead(id ?? "", session?.destination ? buyback : undefined),
    enabled: deciding && id !== undefined && session?.destination != null && buyback !== undefined,
  });

  const put = (s: PublicSessionView) => data.setQueryData(tokenCheckoutRead(s.id).queryKey, s);
  const fail = (error: unknown) => {
    if (id && error instanceof CheckoutRefused && error.code === "WRONG_SECRET") {
      checkoutSecrets.forget(id);
      setRestored(undefined);
      setQuote(undefined);
      setNotice("This checkout was resumed elsewhere. Sign again to continue here.");
      return;
    }
    setNotice(error instanceof CheckoutRefused ? checkoutError(error) : (error as Error).message);
  };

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
    const rip = ripper.begin(pack, {
      pouchArt,
      sealPath,
      walletName: checkedWallet.name,
      from: place.from?.(),
      stayOnPage: true,
    });
    const { session: s, beforeSigning } = prepared;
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

  /** Asks Kasor for a fresh swap of the whole sale: she approves its terms before anything is signed. */
  const quoteSwap = async (sessionId: string, secret: string) => {
    setBusy("quoting");
    setNotice(undefined);
    try {
      const issued = await tokenCheckoutApi.swapQuote(sessionId, secret);
      // The server deducted quote preparation time and checks expiry again before sending.
      const received = Date.now();
      put(issued.session);
      setSeconds(issued.quote.validForSecs);
      setQuote({ ...issued, expires: received + issued.quote.validForSecs * 1000 });
    } catch (error) {
      fail(error);
    } finally {
      setBusy(undefined);
    }
  };

  /** Forgets this page's checkout, so the next Rip opens a fresh one. */
  const forget = () => {
    setId(undefined);
    setRestored(undefined);
    setQuote(undefined);
    setStillOpening(false);
    setNotice(undefined);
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
    keep: () => {
      if (!session || !secret || !connected() || session.wallet !== wallet?.address || busy || routeMismatch)
        return;
      setBusy("keeping");
      setNotice(undefined);
      void tokenCheckoutApi
        .keep(session.id, secret)
        .then((s) => {
          put(s);
          checkoutSecrets.forget(s.id);
          void walletChanged(data, s.wallet);
        })
        .catch(fail)
        .finally(() => setBusy(undefined));
    },
    sell: () => {
      if (
        !held ||
        !checkedWallet ||
        !secret ||
        session.wallet !== checkedWallet.address ||
        buyback === undefined ||
        busy ||
        routeMismatch
      )
        return;
      const sessionId = session.id;
      setBusy("selling");
      setNotice(undefined);
      let saved = false;
      const address = session.card.address;
      const submit = async () => {
        const [fresh, info] = await Promise.all([
          data.fetchQuery({ ...tokenCheckoutRead(sessionId), staleTime: 0 }),
          data.fetchQuery({ ...cardInfoRead(address, checkedWallet.address), staleTime: 0 }),
        ]);
        if (
          !canChoose(fresh) ||
          fresh.wallet !== checkedWallet.address ||
          fresh.card.address !== address ||
          info.owner !== checkedWallet.address
        )
          return;
        await sellCard(checkedWallet, address, buyback, async (signature) => {
          // The first read after a restart must find this signature even if the send never answers.
          const answer = await tokenCheckoutApi.sold(sessionId, signature, secret);
          await data.cancelQueries({ queryKey: tokenCheckoutRead(sessionId).queryKey });
          put(answer.session);
          if (answer.session.salePending !== signature)
            throw new Error("The sale was not submitted. Check your checkout before trying again.");
          checkoutSaleAttempts.keep(sessionId, signature);
          saved = true;
        });
      };
      void submit()
        .catch((error: unknown) => {
          // Once registered, the session's finalized read decides even if the send reported failure.
          if (!saved) fail(error);
        })
        .finally(() => {
          setBusy(undefined);
          void data.invalidateQueries({ queryKey: tokenCheckoutRead(sessionId).queryKey });
          void walletChanged(data, checkedWallet.address);
        });
    },
    quote: () => {
      if (session && secret) void quoteSwap(session.id, secret);
    },
    swap: () => {
      if (
        !session ||
        !secret ||
        !checkedWallet ||
        !quote ||
        !connected() ||
        session.wallet !== checkedWallet.address ||
        busy
      )
        return;
      if (quote.expires <= Date.now()) {
        setQuote(undefined);
        void quoteSwap(session.id, secret);
        return;
      }
      setBusy("swapping");
      setNotice(undefined);
      void checkedWallet
        .signTransaction(quote.transaction)
        .then((signed) => tokenCheckoutApi.sendSwap(session.id, secret, signed))
        .then((s) => {
          put(s);
          setQuote(undefined);
        })
        .catch((error: unknown) => {
          if (walletDeclined(error)) return setNotice(SWAP_DECLINED);
          setQuote(undefined);
          // Kasor alone sends a swap, so a quote that expired before it reached Kasor is simply asked again.
          if (error instanceof CheckoutRefused && error.code === "SWAP_EXPIRED")
            return void quoteSwap(session.id, secret);
          fail(error);
          void data.invalidateQueries({ queryKey: tokenCheckoutRead(session.id).queryKey });
        })
        .finally(() => {
          setBusy(undefined);
          void walletChanged(data, wallet.address);
        });
    },
    keepUsdc: () => {
      if (!session || !secret) return;
      setBusy("keeping-usdc");
      setNotice(undefined);
      setQuote(undefined);
      void tokenCheckoutApi
        .keepUsdc(session.id, secret)
        .then(put)
        .catch(fail)
        .finally(() => setBusy(undefined));
    },
  };

  const wrongWallet =
    session && (session.wallet !== wallet?.address || wallet?.isCurrent?.() === false)
      ? session.wallet
      : undefined;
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
  const step: JourneyScreen = !hydrated
    ? { kind: "loading" }
    : id
      ? journeyScreen({
          session,
          holdsSecret: secret !== undefined,
          cardHeld: held,
          swapsLive: SWAPS,
          buyback,
          failed: routeMismatch
            ? "This link does not match your checkout. Continue from Your Cards."
            : !session && read.error
              ? checkoutError(read.error)
              : undefined,
        })
      : { kind: "pay" };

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

  /** The connected wallet may resume this checkout here after signing a message with it. */
  const recover =
    session && wallet && !wrongWallet && !secret && session.state !== "kept"
      ? () =>
          void signedAction<{ secret: string }>(wallet, { action: "recover", id: session.id })
            .then((result) => {
              checkoutSecrets.keep(session.id, result.secret);
              setRestored(result.secret);
              setNotice(undefined);
            })
            .catch(fail)
      : undefined;

  const view: Omit<TokenCheckoutProps, "on"> = {
    automatic,
    code,
    sealPath,
    sealImage: seal.image,
    pouchArt,
    mint,
    token: identity,
    pack,
    screen,
    balance: wallet ? balance : undefined,
    walletName: wallet?.name,
    worth: worth.data?.mint === session?.destination ? worth.data : undefined,
    saleUnavailable: price.data === null || price.data?.available === false || price.isError,
    quote: quote ? { ...quote.quote, validForSecs: seconds } : undefined,
    busy,
    notice: wrongWallet
      ? `This checkout is for the wallet ${shortAddress(wrongWallet)}. Connect it to go on.`
      : inputPending && screen.kind === "pay"
        ? CHECKING_SWAP
        : (notice ??
          saleNotice ??
          (session && !secret && (deciding || screen.kind === "pay") ? NO_SECRET : undefined)),
    limited: offer?.eligibility.state === "limited" ? offer.eligibility : undefined,
    swapped: !wrongWallet && input.data === "swapped",
    paused: wrongWallet !== undefined || (screen.kind === "pay" && (inputPending || (!!id && !secret))),
    stillOpening,
    swapsLive: screen.kind === "pay" ? swapsLive : SWAPS,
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
