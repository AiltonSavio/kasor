"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { CcError } from "@/lib/cc";
import { NETWORK } from "@/lib/config";
import { walletChanged } from "@/lib/data/client";
import { useCoinPay, useCoinRange, useTrendingCoins } from "@/lib/data/coinRange";
import { usePackOrPump } from "@/lib/data/packOrPump";
import { preloadPack } from "@/lib/data/packPages";
import { usePackList } from "@/lib/data/packs";
import { askOtherTabsToReadPurchases, usePurchases } from "@/lib/data/purchases";
import { useClaimBalance, useUsdcBalance } from "@/lib/data/wallet";
import { describeError } from "@/lib/errorWords";
import {
  awaitVerdict,
  NOTHING_PAID,
  nextInCategory,
  PackStillOpening,
  type RipStage,
  refusalMessage,
  ripPack,
} from "@/lib/flow";
import { browserStore } from "@/lib/history";
import { openPackFromHome } from "@/lib/homeReturn";
import { keepRipped } from "@/lib/keepRipped";
import { readLastPack, rememberPack } from "@/lib/lastPack";
import { packArtFor } from "@/lib/packArt";
import { packFaceUrl } from "@/lib/packFace";
import { chipsFor, filterPacks, indexAfterChip } from "@/lib/packFilter";
import { isPaymentStage, type PackPayment } from "@/lib/packPayment";
import { chosenPack, firstChoice } from "@/lib/packSelection";
import type { Pack } from "@/lib/packs";
import { runPageTransition } from "@/lib/pageTransition";
import { preloadsInView, preloadYourCards, thisConnection } from "@/lib/preload";
import { ripPurchaseMessage } from "@/lib/purchaseWords";
import { ripAction, shortHint } from "@/lib/ripAction";
import { ripTimingStart } from "@/lib/ripTiming";
import { cardPath, packOrPumpPath, packPath } from "@/lib/routes";
import { expectShare, rememberShare } from "@/lib/shareSpace";
import { useGuide } from "./GuideProvider";
import { PackDetailScreen } from "./PackDetailScreen";
import { PackOrPumpScreen } from "./PackOrPumpScreen";
import { PackPaymentModal } from "./PackPaymentModal";
import { PackScreen } from "./PackScreen";
import { type RipController, useRip } from "./RipProvider";
import { preloadRip3D } from "./rip3d/Rip3D";
// The rip's layer is loaded on demand elsewhere; the screens that start a rip carry it, so a rip never waits for it.
import "./RipOverlay";
import { ShareNotice } from "./ShareNotice";
import { AnyTokenLine, useTokenPay } from "./TokenPaySheet";
import { SEEN_AFTER_MS, usePreloadTools } from "./usePreload";
import { useViewer } from "./useViewer";
import { useWallet } from "./WalletContext";

const pressedPack = (): HTMLElement | undefined =>
  [
    ...document.querySelectorAll<HTMLElement>(
      ".pack-lift.selected .pack-float > :first-child, .pack-page-art > :first-child",
    ),
  ].find((el) => el.getBoundingClientRect().width > 0);

/** How long the home screen gives its own reads before it reads a known wallet's Cards behind them. */
const YOURS_AFTER_MS = 1500;

const subscribeNothing = () => () => {};

const useFirstPaint = () =>
  useSyncExternalStore(
    subscribeNothing,
    () => false,
    () => true,
  );

export function App({
  initialPackCode,
  catalogueAge = 0,
  initialPacks,
  lastPack,
  view = "carousel",
}: {
  initialPackCode?: string;
  /** How old `initialPacks` was when the server sent it, by the server's own clock. */
  catalogueAge?: number;
  initialPacks?: Pack[];
  lastPack?: string;
  view?: "carousel" | "pack" | "pack-or-pump";
} = {}) {
  const { wallet, openConnect, starterOnItsWay, setStarterFor, starterRefusal } = useWallet();
  const { purchases, refresh: refreshPurchases } = usePurchases(wallet?.address);
  const walletNow = useRef(wallet?.address);
  const ripRun = useRef(0);
  walletNow.current = wallet?.address;
  const router = useRouter();
  const data = useQueryClient();
  const guide = useGuide();
  const ripper = useRip();
  const [error, setError] = useState<string | PackStillOpening>();
  const [refusal, setRefusal] = useState<string>();
  const [offer, setOffer] = useState<Pack>();
  const [leaving, setLeaving] = useState(false);
  const [payment, setPayment] = useState<PackPayment>();
  const [shareExpected, setShareExpected] = useState(false);
  useLayoutEffect(() => {
    setShareExpected(expectShare(browserStore(), wallet?.address));
  }, [wallet]);
  // Counted on this device's clock, so a phone whose clock is off neither refreshes the list at once nor keeps it too long.
  const [servedAt] = useState(() => Date.now() - catalogueAge);
  const packList = usePackList(initialPacks ? { packs: initialPacks, at: servedAt } : undefined, {
    live: true,
  });
  const readPacksList = packList.packs;
  const packsError = packList.failed;
  const [refused, setRefused] = useState<{ code: string; until: number }>();
  const packs = useMemo(
    () =>
      refused && Date.now() < refused.until
        ? readPacksList?.filter((p) => p.code !== refused.code)
        : readPacksList,
    [readPacksList, refused],
  );
  const firstPaint = useFirstPaint();
  const params = useSearchParams();
  const chipParam = params.get("c");
  const [first] = useState(() =>
    firstChoice(readPacksList ?? [], chipParam, firstPaint ? lastPack : readLastPack()),
  );
  const [selected, setSelected] = useState(first.selected);
  const lastIndex = useRef(0);
  const [chip, setChipState] = useState(first.chip);
  const chipRef = useRef(first.chip);
  const chosenByPlayer = useRef(false);
  // Pack or Pump moves between packs and coins in place: the address follows, the screen is not loaded again.
  const [compared, setCompared] = useState(() => ({
    code: initialPackCode,
    coin: params.get("coin")?.trim() || undefined,
  }));
  const compare = (code: string, coin: string | undefined) => {
    setCompared({ code, coin });
    window.history.replaceState(null, "", packOrPumpPath(code, coin));
  };
  const shownCode = view === "pack-or-pump" ? compared.code : initialPackCode;
  const packOrPump = usePackOrPump(view === "pack-or-pump");
  const comparedCoin = view === "pack-or-pump" ? compared.coin : undefined;
  const trendingCoins = useTrendingCoins(view === "pack-or-pump");
  const coinRange = useCoinRange(comparedCoin);
  const comparedPack = view === "pack-or-pump" ? packs?.find((p) => p.code === shownCode) : undefined;
  const coinPay = useCoinPay(
    NETWORK === "mainnet" && wallet && comparedCoin && comparedPack
      ? { wallet: wallet.address, mint: comparedCoin, due: BigInt(comparedPack.price) * 1_000_000n }
      : undefined,
  );
  const usdc = useUsdcBalance(wallet?.address);
  const balance = usdc.balance;
  const balanceError = usdc.failed ? "Could not read your USDC balance. Try again in a moment." : undefined;
  const { claim, failed: claimUnread } = useClaimBalance(wallet?.address);
  useEffect(() => {
    if (wallet && claim !== undefined) rememberShare(browserStore(), wallet.address, claim);
  }, [wallet, claim]);
  const claimable = !wallet ? 0n : (claim ?? (claimUnread ? 0n : undefined));

  // A list that arrives after the first draw opens on the pack asked for, unless the Player has chosen one already.
  const listArrived = useRef(readPacksList !== undefined);
  useEffect(() => {
    if (!readPacksList || listArrived.current) return;
    listArrived.current = true;
    const want = initialPackCode ?? readLastPack();
    if (
      !chosenByPlayer.current &&
      want &&
      filterPacks(readPacksList, chipRef.current).some((p) => p.code === want)
    )
      setSelected(want);
  }, [readPacksList, initialPackCode]);

  const shown = useMemo(() => (packs ? filterPacks(packs, chip) : undefined), [packs, chip]);
  const chips = useMemo(() => chipsFor(packs ?? [], chip), [packs, chip]);
  const pack =
    view !== "carousel"
      ? packs?.find((p) => p.code === shownCode)
      : shown
        ? chosenPack(shown, selected, lastIndex.current)
        : undefined;
  const index = pack && shown ? shown.indexOf(pack) : 0;
  lastIndex.current = index;
  const setIndex = (next: number) => {
    chosenByPlayer.current = true;
    setSelected(shown?.[next]?.code);
  };
  const setChip = (id: string) => {
    if (id === chipRef.current) return;
    const next = packs ? filterPacks(packs, id) : [];
    chipRef.current = id;
    setChipState(id);
    setSelected(next[indexAfterChip(pack?.code, next)]?.code);
    const url = new URL(window.location.href);
    if (id === "all") url.searchParams.delete("c");
    else url.searchParams.set("c", id);
    window.history.replaceState(null, "", url);
  };
  useEffect(() => {
    if (pack) rememberPack(pack.code);
  }, [pack]);

  const preloads = usePreloadTools();
  const viewer = useViewer();
  // The pack in the middle of the carousel, once it has stayed there a moment: its screen and data are there on the tap.
  const middle = view === "carousel" ? pack?.code : undefined;
  useEffect(() => {
    if (!middle || !preloadsInView(thisConnection())) return;
    const seen = setTimeout(() => preloadPack(preloads.client, preloads.screens, middle), SEEN_AFTER_MS);
    return () => clearTimeout(seen);
  }, [middle, preloads.client, preloads.screens]);
  // A known wallet's Cards, read while the Player is on the home screen, once its own reads have gone out.
  const home = view === "carousel";
  useEffect(() => {
    if (!home || !viewer || !preloadsInView(thisConnection())) return;
    const later = setTimeout(
      () => preloadYourCards(preloads.client, preloads.screens, viewer),
      YOURS_AFTER_MS,
    );
    return () => clearTimeout(later);
  }, [home, viewer, preloads.client, preloads.screens]);
  const action = ripAction({
    price: pack?.price,
    hasWallet: wallet !== undefined,
    balance,
    leaving,
    starterOnItsWay,
    swaps: NETWORK === "mainnet",
  });
  useEffect(() => {
    if (starterOnItsWay && balance !== undefined && balance > 0n) setStarterFor(undefined);
  }, [starterOnItsWay, balance, setStarterFor]);

  const ripPackNow = async (chosen: Pack): Promise<boolean> => {
    if (!wallet) {
      openConnect();
      return false;
    }
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      void preloadRip3D().catch(() => undefined);
      void packFaceUrl(
        packArtFor({ ...chosen, category: chosen.category.label }),
        chosen.price,
        chosen.category.label,
      ).catch(() => undefined);
    }
    const run = ++ripRun.current;
    tokenPay.forget();
    setError(undefined);
    setRefusal(undefined);
    setOffer(undefined);
    if ((await guide.beforePurchase()) === "cancel") return false;
    ripTimingStart();
    setLeaving(true);
    await new Promise((resolve) => setTimeout(resolve, 260));
    const from = pressedPack();
    const started: { rip?: RipController } = {};
    const ripFrom = (stage: RipStage): RipController => {
      if (!started.rip) {
        started.rip = ripper.begin(chosen, { walletName: wallet.name, from, stage });
        setPayment(undefined);
      }
      return started.rip;
    };
    setPayment({ stage: "reserving" });
    setLeaving(false);
    refreshPurchases(wallet.address);
    const refuse = (message: string) => {
      if (started.rip) started.rip.fail();
      else setPayment({ stage: "reserving", failed: message });
    };
    try {
      const reveal = await ripPack(
        wallet,
        chosen,
        (stage) => (isPaymentStage(stage) ? setPayment({ stage }) : ripFrom(stage).setStage(stage)),
        {
          onCard: (card) => {
            ripFrom("opening").expect(card);
            router.prefetch(cardPath(card.address));
          },
        },
      );
      if (walletNow.current !== wallet.address) {
        started.rip?.fail();
        setPayment(undefined);
        return false;
      }
      keepRipped(reveal, wallet.address);
      const rip = ripFrom("pricing");
      rip.deliver(reveal, () => router.push(cardPath(reveal.card.address)));
      return true;
    } catch (e) {
      if (e instanceof CcError && e.refusal) {
        const message = refusalMessage(e.refusal, chosen.name);
        refuse(message);
        setRefusal(message);
        setOffer(packs ? nextInCategory(packs, chosen.code) : undefined);
        setRefused({ code: chosen.code, until: Date.now() + 60_000 });
      } else {
        refuse(e instanceof PackStillOpening ? e.message : describeError(e));
        setError(e instanceof PackStillOpening ? e : describeError(e));
        if (e instanceof PackStillOpening) {
          void awaitVerdict(e.purchaseId).then((outcome) => {
            void walletChanged(data, wallet.address);
            askOtherTabsToReadPurchases(wallet.address);
            if (ripRun.current !== run || walletNow.current !== wallet.address) return;
            if (outcome === "nothing-paid") setError(NOTHING_PAID);
            else if (outcome === "settled") setError(undefined);
          });
        }
      }
      return false;
    } finally {
      // The rip's payment is confirmed by the server, not this page: its balance, purchases and claim are read again here.
      void walletChanged(data, wallet.address);
      askOtherTabsToReadPurchases(wallet.address);
    }
  };

  const swapFor = useRef<Pack>(undefined);
  const tokenPay = useTokenPay({
    purpose: "pack",
    wallet,
    rip: async () => (swapFor.current ? ripPackNow(swapFor.current) : false),
  });
  const payWithToken = async (chosen: Pack, prefer?: string) => {
    if ((await guide.beforePurchase()) === "cancel") return;
    swapFor.current = chosen;
    tokenPay.show(BigInt(chosen.price) * 1_000_000n, { prefer });
  };

  const pending = purchases?.find((p) => p.locksWallet);
  const message = ripPurchaseMessage(pending, error ?? refusal, Date.now(), balanceError);
  const rip = {
    label: action.label,
    disabled: action.disabled || pending !== undefined,
    onRip: (chosen: Pack) => void (action.offer ? payWithToken(chosen) : ripPackNow(chosen)),
    footnote:
      !message.error && !message.hint && !pending && action.offer && balance !== undefined ? (
        <AnyTokenLine held={balance} />
      ) : undefined,
    hint: message.hint ? (
      <p className="muted pack-hint" aria-live="polite">
        {message.hint}
      </p>
    ) : tokenPay.swappedOnly && !pending && !action.offer ? (
      <p className="muted pack-hint" aria-live="polite">
        Your swap went through, so the USDC is in your wallet. Rip pays with it.
      </p>
    ) : !message.error && !pending && action.note === "short" && pack ? (
      <p className="muted pack-hint" aria-live="polite">
        {shortHint({ price: pack.price, balance, starterRefusal })}
      </p>
    ) : undefined,
  };

  const paymentModal = (
    <PackPaymentModal
      payment={payment}
      walletName={wallet?.name ?? ""}
      onClose={() => setPayment(undefined)}
    />
  );

  const takeOffer = offer
    ? {
        pack: offer,
        onTake: () => {
          setError(undefined);
          setRefusal(undefined);
          setOffer(undefined);
          router.push(packPath(offer.code));
        },
      }
    : undefined;

  if (view === "pack-or-pump") {
    // On mainnet, a compared coin the wallet holds and can pay with opens the token sheet on it.
    const coinRip = coinPay
      ? {
          ...rip,
          onRip: (chosen: Pack) => void payWithToken(chosen, coinPay.mint),
          hint: message.hint ? (
            rip.hint
          ) : (
            <p className="muted pack-hint" aria-live="polite">
              Rip pays with your ${coinPay.symbol}: a swap, then the pack.
            </p>
          ),
        }
      : rip;
    return (
      <>
        {tokenPay.sheet}
        {paymentModal}
        <PackOrPumpScreen
          code={shownCode ?? ""}
          pack={pack}
          packs={packs}
          view={packOrPump}
          rip={coinRip}
          error={message.error}
          offer={takeOffer}
          choice={{
            coin: comparedCoin,
            trending: trendingCoins,
            range: coinRange,
            onCompare: compare,
          }}
        />
      </>
    );
  }

  if (view === "pack") {
    const named = packs?.find((p) => p.code === initialPackCode);
    return (
      <>
        {tokenPay.sheet}
        {paymentModal}
        <PackDetailScreen
          code={initialPackCode}
          pack={named}
          loading={packs === undefined && !packsError}
          rip={rip}
          error={message.error}
          refusal={refusal}
          {...(packsError ? { onRetry: packList.retry } : {})}
          offer={takeOffer}
        />
      </>
    );
  }

  return (
    <>
      {tokenPay.sheet}
      {paymentModal}
      <PackScreen
        packs={shown}
        total={packs?.length ?? 0}
        chips={chips}
        chip={chip}
        onChip={setChip}
        packsError={packsError}
        onRetryPacks={packList.retry}
        index={index}
        onIndex={setIndex}
        onIntent={(touched) => preloadPack(preloads.client, preloads.screens, touched.code)}
        onOpen={(opened) => {
          const el = document.querySelector<HTMLElement>(".carousel-item .pack-lift.selected .pack-img");
          runPageTransition(
            () => {
              openPackFromHome(opened.code);
              router.push(packPath(opened.code));
            },
            el ? { hero: { el, name: "pack-art" } } : {},
          );
        }}
        collect={<ShareNotice amount={claimable} expected={shareExpected} />}
        rip={rip}
        error={message.error}
        offer={
          offer
            ? {
                pack: offer,
                onTake: () => {
                  setError(undefined);
                  setRefusal(undefined);
                  setOffer(undefined);
                  chosenByPlayer.current = true;
                  setSelected(offer.code);
                },
              }
            : undefined
        }
        leaving={leaving}
      />
    </>
  );
}
