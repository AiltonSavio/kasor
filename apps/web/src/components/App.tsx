"use client";

import { useRouter, useSearchParams } from "next/navigation";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { stashReveal } from "@/lib/cardData";
import { CcError } from "@/lib/cc";
import { usdcBalance } from "@/lib/chain";
import { readClaimBalance } from "@/lib/claimRead";
import { NETWORK } from "@/lib/config";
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
import { markJustRipped } from "@/lib/justRipped";
import { readLastPack, rememberPack } from "@/lib/lastPack";
import { packArtFor } from "@/lib/packArt";
import { packFaceUrl } from "@/lib/packFace";
import { chipsFor, filterPacks, indexAfterChip } from "@/lib/packFilter";
import { isPaymentStage, type PackPayment } from "@/lib/packPayment";
import { chosenPack, firstChoice } from "@/lib/packSelection";
import type { Pack } from "@/lib/packs";
import { runPageTransition } from "@/lib/pageTransition";
import { ripPurchaseMessage } from "@/lib/purchaseWords";
import { readPacks } from "@/lib/readPacks";
import { saveReceipt } from "@/lib/receipts";
import { ripAction, shortHint } from "@/lib/ripAction";
import { ripTimingStart } from "@/lib/ripTiming";
import { cardPath, packPath } from "@/lib/routes";
import { expectShare, rememberShare } from "@/lib/shareSpace";
import { useKeyedState } from "@/lib/useKeyedState";
import { refreshPurchases, usePurchases } from "@/lib/usePurchases";
import { useGuide } from "./GuideProvider";
import { PackDetailScreen } from "./PackDetailScreen";
import { PackPaymentModal } from "./PackPaymentModal";
import { PackScreen } from "./PackScreen";
import { type RipController, useRip } from "./RipProvider";
import { preloadRip3D } from "./rip3d/Rip3D";
// The rip's layer is loaded on demand elsewhere; the screens that start a rip carry it, so a rip never waits for it.
import "./RipOverlay";
import { ShareNotice } from "./ShareNotice";
import { AnyTokenLine, useTokenPay } from "./TokenPaySheet";
import { useWallet } from "./WalletContext";

const pressedPack = (): HTMLElement | undefined =>
  [
    ...document.querySelectorAll<HTMLElement>(
      ".pack-lift.selected .pack-float > :first-child, .pack-page-art > :first-child",
    ),
  ].find((el) => el.getBoundingClientRect().width > 0);

const subscribeNothing = () => () => {};

const useFirstPaint = () =>
  useSyncExternalStore(
    subscribeNothing,
    () => false,
    () => true,
  );

// This tab keeps the monotonic refresh deadline across Back navigation.
let seenCatalogue: { at: number; due: number } | undefined;

export function App({
  initialPackCode,
  catalogueAt,
  catalogueFreshFor = 0,
  initialPacks,
  lastPack,
  view = "carousel",
}: {
  initialPackCode?: string;
  catalogueAt?: number;
  catalogueFreshFor?: number;
  initialPacks?: Pack[];
  lastPack?: string;
  view?: "carousel" | "pack";
} = {}) {
  const { wallet, openConnect, fundedTick, starterOnItsWay, setStarterFor, starterRefusal } = useWallet();
  const { purchases } = usePurchases(wallet?.address);
  const walletNow = useRef(wallet?.address);
  const ripRun = useRef(0);
  walletNow.current = wallet?.address;
  const router = useRouter();
  const guide = useGuide();
  const ripper = useRip();
  const [error, setError] = useState<string | PackStillOpening>();
  const [refusal, setRefusal] = useState<string>();
  const [offer, setOffer] = useState<Pack>();
  const [leaving, setLeaving] = useState(false);
  const [payment, setPayment] = useState<PackPayment>();
  const [claimable, setClaimable] = useState<bigint>();
  const [shareExpected, setShareExpected] = useState(false);
  useLayoutEffect(() => {
    setShareExpected(expectShare(browserStore(), wallet?.address));
  }, [wallet]);
  const [readPacksList, setPacks] = useState<Pack[] | undefined>(initialPacks);
  const [refused, setRefused] = useState<{ code: string; until: number }>();
  const packs = useMemo(
    () =>
      refused && Date.now() < refused.until
        ? readPacksList?.filter((p) => p.code !== refused.code)
        : readPacksList,
    [readPacksList, refused],
  );
  const retry = useRef({ at: -1, delay: 2000 });
  useEffect(() => {
    if (initialPacks) setPacks(initialPacks);
  }, [initialPacks]);
  useEffect(() => {
    if (catalogueAt === undefined) return;
    const observed = performance.now() + catalogueFreshFor;
    if (!seenCatalogue || catalogueAt > seenCatalogue.at) seenCatalogue = { at: catalogueAt, due: observed };
    else if (catalogueAt === seenCatalogue.at) seenCatalogue.due = Math.min(seenCatalogue.due, observed);
    const due = seenCatalogue.at === catalogueAt ? seenCatalogue.due : 0;
    if (retry.current.at !== catalogueAt) retry.current = { at: catalogueAt, delay: 2000 };
    let timer: number;
    function schedule() {
      window.clearTimeout(timer);
      if (document.hidden) return;
      timer = window.setTimeout(
        () => {
          router.refresh();
          retry.current.delay = Math.min(60_000, retry.current.delay * 2);
          schedule();
        },
        Math.max(retry.current.delay, due - performance.now()),
      );
    }
    schedule();
    document.addEventListener("visibilitychange", schedule);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [catalogueAt, catalogueFreshFor, router]);
  const [packsError, setPacksError] = useState(false);
  const firstPaint = useFirstPaint();
  const chipParam = useSearchParams().get("c");
  const [first] = useState(() =>
    firstChoice(initialPacks ?? [], chipParam, firstPaint ? lastPack : readLastPack()),
  );
  const [selected, setSelected] = useState(first.selected);
  const lastIndex = useRef(0);
  const [chip, setChipState] = useState(first.chip);
  const chipRef = useRef(first.chip);
  const chosenByPlayer = useRef(false);
  const [read, setRead] = useKeyedState<string | undefined, { balance?: bigint; error?: string }>(
    wallet?.address,
  );
  const balance = read?.balance;
  const balanceError = read?.error;

  const refreshClaim = useCallback(async () => {
    if (!wallet) return setClaimable(0n);
    try {
      const amount = await readClaimBalance(wallet.address);
      rememberShare(browserStore(), wallet.address, amount);
      setClaimable(amount);
    } catch {
      setClaimable(0n);
    }
  }, [wallet]);
  useEffect(() => {
    void refreshClaim();
  }, [refreshClaim]);

  const loadPacks = useCallback(async () => {
    setPacksError(false);
    try {
      const list = await readPacks();
      setPacks(list);
      const shownNow = filterPacks(list, chipRef.current);
      const want = initialPackCode ?? readLastPack();
      if (!chosenByPlayer.current && want && shownNow.some((p) => p.code === want)) setSelected(want);
    } catch {
      setPacks(undefined);
      setPacksError(true);
    }
  }, [initialPackCode]);
  const served = useRef(catalogueAt !== undefined || initialPacks !== undefined);
  useEffect(() => {
    if (!served.current) void loadPacks();
  }, [loadPacks]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: starter funds trigger a fresh balance read
  useEffect(() => {
    if (!wallet) return;
    let current = true;
    void usdcBalance(wallet.address).then(
      (amount) => {
        if (current) setRead({ balance: amount });
      },
      () => {
        if (!current) return;
        setRead((was) => ({
          balance: was?.balance,
          error: "Could not read your USDC balance. Try again in a moment.",
        }));
      },
    );
    return () => {
      current = false;
    };
  }, [wallet, fundedTick, setRead]);

  const shown = useMemo(() => (packs ? filterPacks(packs, chip) : undefined), [packs, chip]);
  const chips = useMemo(() => chipsFor(packs ?? [], chip), [packs, chip]);
  const pack =
    view === "pack"
      ? packs?.find((p) => p.code === initialPackCode)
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
        (card) => {
          ripFrom("opening").expect(card);
          router.prefetch(cardPath(card.address));
        },
      );
      if (walletNow.current !== wallet.address) {
        started.rip?.fail();
        setPayment(undefined);
        return false;
      }
      stashReveal(reveal);
      saveReceipt(reveal.card.address, "purchase", reveal.paymentSignature);
      markJustRipped(sessionStorage, reveal.card.address, wallet.address, reveal.purchaseId);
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
            refreshPurchases(wallet.address);
            if (ripRun.current !== run || walletNow.current !== wallet.address) return;
            if (outcome === "nothing-paid") setError(NOTHING_PAID);
            else if (outcome === "settled") setError(undefined);
          });
        }
      }
      return false;
    } finally {
      refreshPurchases(wallet.address);
    }
  };

  const swapFor = useRef<Pack>(undefined);
  const tokenPay = useTokenPay({
    purpose: "pack",
    wallet,
    rip: async () => (swapFor.current ? ripPackNow(swapFor.current) : false),
  });
  const payWithToken = async (chosen: Pack) => {
    if ((await guide.beforePurchase()) === "cancel") return;
    swapFor.current = chosen;
    tokenPay.show(BigInt(chosen.price) * 1_000_000n);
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
          {...(packsError ? { onRetry: () => void loadPacks() } : {})}
          offer={
            offer
              ? {
                  pack: offer,
                  onTake: () => {
                    setError(undefined);
                    setRefusal(undefined);
                    setOffer(undefined);
                    router.push(packPath(offer.code));
                  },
                }
              : undefined
          }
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
        onRetryPacks={() => void loadPacks()}
        index={index}
        onIndex={setIndex}
        onOpen={(opened) => {
          const el = document.querySelector<HTMLElement>(".carousel-item .pack-lift.selected .pack-img");
          runPageTransition(
            () => router.push(packPath(opened.code)),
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
