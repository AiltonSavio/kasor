"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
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
import type { RipStage } from "@/lib/flow";
import { PackStillOpening, ripPack, sellCard } from "@/lib/flow";
import { browserStore, recordSold, soldRecord } from "@/lib/history";
import { isPaymentStage, type PackPayment } from "@/lib/packPayment";
import type { Pack } from "@/lib/packs";
import { ripAction, shortHint } from "@/lib/ripAction";
import { packTerms } from "@/lib/ripAgain";
import { ripTimingStart } from "@/lib/ripTiming";
import { tokenBuyPath } from "@/lib/routes";
import { walletDeclined } from "@/lib/rpcRetry";
import type { Published, Source } from "@/lib/tokenPack/community";
import { swapsOn } from "@/lib/tokenSwap";
import { WSOL_MINT } from "@/lib/tokenVerdict";
import { Button } from "../Button";
import { PackPaymentModal } from "../PackPaymentModal";
import type { RipController } from "../RipProvider";
import { useRip } from "../RipProvider";
import { SiteHeader } from "../SiteHeader";
import { useTokenPay } from "../TokenPaySheet";
import { useWallet } from "../WalletContext";
import { type Busy, TokenCheckoutView, type TokenMoves } from "./TokenCheckoutView";
import { usePouch } from "./usePouch";
import { useTokenSeal } from "./useTokenSeal";

const soldOutPack = (pack: Pack) =>
  pack.tiers.some((tier) => tier.odds > 0 && tier.stock !== undefined && tier.stock <= 0);
const SWAPS = swapsOn(NETWORK);
const SWAP_DECLINED = "You declined in your wallet. Your USDC is still in it.";
const NO_SECRET = "Connect the original wallet and sign a message to resume here.";
const NOT_OFFERED =
  "This Pack can't be bought for this token right now. Pick another from the token's Packs.";

function canChoose(
  session: PublicSessionView | undefined,
): session is PublicSessionView & { card: CheckoutCard } {
  return session?.state === "revealed" && !session.salePending && !!session.card;
}

const neverChanges = () => () => {};

/** Runs Ana's own checkout of one Pack for a token: opens it, rips, then keeps, or sells and swaps into her token. */
export function TokenCheckout({
  mint: requestedMint,
  code: requestedCode,
  community,
  shelf,
}: {
  shelf?: { pack: Pack; sealPath?: string; art?: string };
  mint: string;
  code: string;
  community?: { page: Published; source: Source };
}) {
  const params = useSearchParams();
  const router = useRouter();
  const data = useQueryClient();
  const ripper = useRip();
  const { wallet, openConnect, starterRefusal, starterOnItsWay, setStarterFor } = useWallet();
  const [payment, setPayment] = useState<PackPayment>();
  const running = useRef(false);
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
  const { balance } = useUsdcBalance(wallet?.address);
  useEffect(() => {
    if (shelf && starterOnItsWay && balance !== undefined && balance > 0n) setStarterFor(undefined);
  }, [shelf, starterOnItsWay, balance, setStarterFor]);
  const hydrated = useSyncExternalStore(
    neverChanges,
    () => true,
    () => false,
  );
  const [id, setId] = useState<string | undefined>(() =>
    shelf ? undefined : (params.get("session") ?? undefined),
  );
  const [restored, setRestored] = useState<string>();
  const [busy, setBusy] = useState<Busy>();
  const [notice, setNotice] = useState<string>();
  const [stillOpening, setStillOpening] = useState(false);
  const [quote, setQuote] = useState<IssuedSwap & { expires: number }>();
  const [seconds, setSeconds] = useState(0);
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
  const automatic = !!community || !id || session?.source !== undefined || params.get("from") === "mint";
  const mint = session ? (session.destination ?? NETWORKS.mainnet.usdcMint) : requestedMint;
  const code = session?.pack?.code ?? session?.confirming?.code ?? requestedCode;
  const options = tokenPacksRead(mint);
  const token = useQuery({
    ...options,
    // The comparison refreshes as routes change. Refresh the limit that governs it while choosing payment.
    refetchInterval: !session || session.state === "opened" ? options.refetchInterval : false,
  });
  const pack = shelf?.pack ?? packList.packs?.find((p) => p.code === code);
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
  const seal = useTokenSeal(!shelf && automatic ? identity?.image : undefined);
  const sealPath = shelf ? shelf.sealPath : automatic ? seal.path : undefined;
  const designArt = usePouch(pack, shelf ? undefined : community?.page.draft);
  const pouchArt = shelf ? shelf.art : designArt;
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
    if (shelf) return fresh;
    const resume = `${tokenBuyPath(mint, code)}?session=${fresh.id}${automatic ? "&from=mint" : ""}`;
    // Keep the branded checkout mounted through approval. A refresh can resume without the page.
    if (community) window.history.replaceState(null, "", resume);
    else router.replace(resume);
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
    if (!checkedWallet || !pack || running.current) return false;
    running.current = true;
    if (shelf) {
      ripTimingStart();
      setPayment({ stage: "reserving" });
      void import("../rip3d/Rip3D").then((m) => m.preloadRip3D()).catch(() => undefined);
    }
    setNotice(undefined);
    setBusy("checking");
    let prepared: Awaited<ReturnType<typeof prepare>>;
    try {
      prepared = await prepare(packTerms(pack).price, "payment");
    } catch (error) {
      fail(error);
      running.current = false;
      setPayment(undefined);
      setBusy(undefined);
      return false;
    }
    const { session: s, beforeSigning } = prepared;
    const resume = `${tokenBuyPath(mint, code)}?session=${s.id}&from=mint`;
    const options = { pouchArt, sealPath, walletName: checkedWallet.name, stayOnPage: true };
    const from = shelf
      ? (document.querySelector<HTMLElement>(
          ".pack-lift.selected .pack-float > :first-child, .pack-page-art > :first-child",
        ) ?? undefined)
      : undefined;
    let rip: RipController | undefined = shelf ? undefined : ripper.begin(pack, options);
    const vault = (stage: RipStage) => {
      if (!rip) {
        rip = ripper.begin(pack, { ...options, stage, from });
        setPayment(undefined);
        router.push(resume);
      }
      return rip;
    };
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
        if (shelf && isPaymentStage(stage)) setPayment({ stage });
        else vault(stage).setStage(stage);
      },
      { onCard: (c) => vault("opening").expect(c), checkout: s },
    )
      .then((reveal) => {
        const priced: BulkBuyback = {
          available: true,
          price: reveal.buyback,
          expiresAt: reveal.buybackEndsAt,
        };
        data.setQueryData(buybackRead(reveal.card.address).queryKey, priced);
        vault("pricing").deliver(reveal, () => undefined);
        return true;
      })
      .catch((error: unknown) => {
        rip?.fail();
        setPayment(undefined);
        if (error instanceof PackStillOpening) {
          setStillOpening(true);
          if (shelf && !rip) router.push(resume);
        } else fail(error);
        return false;
      })
      .finally(async () => {
        void walletChanged(data, checkedWallet.address);
        await data.invalidateQueries({ queryKey: tokenCheckoutRead(s.id).queryKey });
        running.current = false;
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

  const on: TokenMoves = {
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
    again: () => {
      setId(undefined);
      setRestored(undefined);
      setQuote(undefined);
      setStillOpening(false);
      setNotice(undefined);
      router.push(tokenBuyPath(mint, code));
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
  if (shelf) {
    const action = ripAction({
      price: shelf.pack.price,
      hasWallet: !!wallet,
      balance,
      leaving: !!busy,
      starterOnItsWay,
      swaps: swapsLive && !!destinationOf(mint),
    });
    const message =
      notice ??
      (screen.kind === "failed"
        ? screen.message
        : action.note === "short" && !action.offer
          ? shortHint({ price: shelf.pack.price, balance, starterRefusal })
          : undefined);
    const disabled =
      action.disabled || !!busy || screen.kind !== "pay" || inputPending || !!wrongWallet || stillOpening;
    return (
      <>
        <PackPaymentModal
          payment={payment}
          walletName={wallet?.name ?? ""}
          onClose={() => setPayment(undefined)}
        />
        {tokenPay.sheet}
        {message && (
          <p className="pack-hint" role="alert">
            {message}
          </p>
        )}
        <Button
          variant="primary"
          className="rip"
          sweep
          disabled={disabled}
          onClick={action.offer ? on.payWithToken : on.pay}
        >
          {action.label}
        </Button>
        {swapsLive && identity && destinationOf(mint) && !action.offer && input.data !== "swapped" && (
          <Button variant="quiet" size="text" disabled={disabled} onClick={on.payWithToken}>
            Pay with {identity.symbol}
          </Button>
        )}
      </>
    );
  }
  return (
    <div className="page">
      <SiteHeader />
      {!wrongWallet && screen.kind === "pay" ? tokenPay.sheet : null}
      {session && wallet && !wrongWallet && !secret && session.state !== "kept" && (
        <Button
          onClick={() =>
            void signedAction<{ secret: string }>(wallet, { action: "recover", id: session.id })
              .then((result) => {
                checkoutSecrets.keep(session.id, result.secret);
                setRestored(result.secret);
                setNotice(undefined);
              })
              .catch(fail)
          }
        >
          Resume with wallet
        </Button>
      )}
      <TokenCheckoutView
        compare
        automatic={automatic}
        code={code}
        sealPath={sealPath}
        sealImage={seal.image}
        pouchArt={pouchArt}
        mint={mint}
        token={identity}
        pack={pack}
        screen={screen}
        balance={wallet ? balance : undefined}
        walletName={wallet?.name}
        worth={worth.data?.mint === session?.destination ? worth.data : undefined}
        saleUnavailable={price.data === null || price.data?.available === false || price.isError}
        quote={quote ? { ...quote.quote, validForSecs: seconds } : undefined}
        busy={busy}
        notice={
          wrongWallet
            ? `This checkout is for the wallet ${shortAddress(wrongWallet)}. Connect it to go on.`
            : inputPending && screen.kind === "pay"
              ? "Checking your last swap. No new payment is needed yet."
              : (notice ??
                saleNotice ??
                (session && !secret && (deciding || screen.kind === "pay") ? NO_SECRET : undefined))
        }
        limited={offer?.eligibility.state === "limited" ? offer.eligibility : undefined}
        swapped={!wrongWallet && input.data === "swapped"}
        paused={wrongWallet !== undefined || (screen.kind === "pay" && (inputPending || (!!id && !secret)))}
        stillOpening={stillOpening}
        swapsLive={screen.kind === "pay" ? swapsLive : SWAPS}
        on={on}
      />
    </div>
  );
}
