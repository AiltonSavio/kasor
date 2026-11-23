"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { stashReveal } from "@/lib/cardData";
import { CcError } from "@/lib/cc";
import { buildFaucetTransaction, sendAndConfirm, solBalance, usdcBalance } from "@/lib/chain";
import { collectClaim, readClaimBalance } from "@/lib/claim";
import { FAUCET_USDC } from "@/lib/config";
import { describeError, emptyPackMessage, type RipStage, ripPack } from "@/lib/flow";
import { readLastPack, rememberPack } from "@/lib/lastPack";
import { formatUsdc } from "@/lib/money";
import { accentFor, type Pack } from "@/lib/packs";
import { cardPath, packPath } from "@/lib/routes";
import { Collect } from "./Collect";
import { PackArt } from "./PackArt";
import { PackDetailScreen } from "./PackDetailScreen";
import { PackScreen } from "./PackScreen";
import { SiteHeader } from "./SiteHeader";
import { useWallet } from "./WalletContext";

const STAGES: Record<RipStage, string> = {
  paying: "Waiting for your approval, then paying",
  opening: "Collector Crypt is drawing your Card",
  pricing: "Reading the Buyback Price",
};

type Screen = { name: "start" } | { name: "ripping"; stage: RipStage; pack: Pack };

/** The first screen: the pack carousel. A rip moves to the new Card's own screen. */
export function App({
  initialPackCode,
  view = "carousel",
}: {
  initialPackCode?: string;
  view?: "carousel" | "pack";
} = {}) {
  const { wallet, chooseWallet, openConnect, fundedTick } = useWallet();
  const router = useRouter();
  const [screen, setScreen] = useState<Screen>({ name: "start" });
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [claimable, setClaimable] = useState<bigint>(0n);
  const [packs, setPacks] = useState<Pack[]>();
  const [packsError, setPacksError] = useState(false);
  const [index, setIndexState] = useState(0);
  const chosenByPlayer = useRef(false);
  const setIndex = useCallback((next: number) => {
    chosenByPlayer.current = true;
    setIndexState(next);
  }, []);
  const [balance, setBalance] = useState<bigint>();
  const [sol, setSol] = useState<bigint>();
  const [funding, setFunding] = useState(false);

  const refreshClaim = useCallback(async () => {
    if (!wallet) return setClaimable(0n);
    try {
      setClaimable(await readClaimBalance(wallet.address));
    } catch {
      setClaimable(0n);
    }
  }, [wallet]);
  useEffect(() => {
    void refreshClaim();
  }, [refreshClaim]);

  const collect = async () => {
    if (!wallet) return;
    setBusy(true);
    setError(undefined);
    try {
      await collectClaim(wallet);
      await refreshClaim();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  const loadPacks = useCallback(async () => {
    setPacksError(false);
    try {
      const res = await fetch("/api/packs");
      const body = (await res.json()) as { packs?: Pack[] };
      if (!res.ok || !body.packs) throw new Error("no packs");
      const list = body.packs;
      setPacks(list);
      const want = initialPackCode ?? readLastPack();
      const wanted = want ? list.findIndex((p) => p.code === want) : -1;
      setIndexState((i) =>
        wanted >= 0 && !chosenByPlayer.current ? wanted : Math.min(i, Math.max(0, list.length - 1)),
      );
    } catch {
      setPacks(undefined);
      setPacksError(true);
    }
  }, [initialPackCode]);
  useEffect(() => {
    void loadPacks();
  }, [loadPacks]);

  const refreshBalance = useCallback(async () => {
    if (wallet) {
      setBalance(await usdcBalance(wallet.address));
      setSol(await solBalance(wallet.address));
    }
  }, [wallet]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `fundedTick` is the signal to read the balances again
  useEffect(() => {
    setBalance(undefined);
    refreshBalance().catch(() => setError("Could not read your USDC balance. Try again in a moment."));
  }, [refreshBalance, fundedTick]);

  /** Devnet sandbox: asks the server for starter SOL and USDC for this wallet. */
  const getStarter = useCallback(async () => {
    if (process.env.NEXT_PUBLIC_NETWORK === "mainnet" || !wallet) return;
    setFunding(true);
    setError(undefined);
    try {
      const { requestStarterFunds } = await import("@/lib/drip");
      const r = await requestStarterFunds(wallet.address);
      if (!r.ok) setError(r.message);
      await refreshBalance();
    } finally {
      setFunding(false);
    }
  }, [wallet, refreshBalance]);

  const forgetDemo = useCallback(async () => {
    if (process.env.NEXT_PUBLIC_NETWORK === "mainnet") return;
    const { forgetDemoWallet } = await import("@/lib/wallet/demo");
    forgetDemoWallet();
    chooseWallet(undefined);
  }, [chooseWallet]);

  const getUsdc = useCallback(async () => {
    if (process.env.NEXT_PUBLIC_NETWORK === "mainnet" || !wallet) return;
    setBusy(true);
    setError(undefined);
    try {
      const signed = await wallet.signTransaction(await buildFaucetTransaction(wallet.address, FAUCET_USDC));
      await sendAndConfirm(signed);
      await refreshBalance();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  }, [wallet, refreshBalance]);

  const pack = packs?.[index];
  useEffect(() => {
    if (pack) rememberPack(pack.code);
  }, [pack]);
  const price = pack ? BigInt(pack.price) * 1_000_000n : undefined;
  const afford = balance !== undefined && price !== undefined && balance >= price;
  const needMore =
    price !== undefined && balance !== undefined && balance < price ? price - balance : undefined;

  const ripPackNow = async (chosen: Pack) => {
    if (!wallet) return openConnect();
    setError(undefined);
    // The chosen pack lifts and the others fade (a moment), then the rip screen takes over with the same pack.
    setLeaving(true);
    await new Promise((resolve) => setTimeout(resolve, 260));
    setScreen({ name: "ripping", stage: "paying", pack: chosen });
    setLeaving(false);
    try {
      const reveal = await ripPack(wallet, [chosen.code], (stage) =>
        setScreen({ name: "ripping", stage, pack: chosen }),
      );
      stashReveal(reveal);
      router.push(cardPath(reveal.card.address));
    } catch (e) {
      if (e instanceof CcError && e.machineEmpty) {
        setError(emptyPackMessage(chosen.name));
        void fetch("/api/packs", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ code: chosen.code }),
        }).catch(() => undefined);
        void loadPacks();
      } else {
        setError(describeError(e));
      }
      setScreen({ name: "start" });
    }
  };

  if (screen.name === "ripping") {
    return (
      <div className="page">
        <SiteHeader />
        <main className="screen">
          <div className="ripping-pack">
            <PackArt pack={screen.pack} accent={accentFor(screen.pack.price)} />
          </div>
          <div className="below center">
            <h1 className="title">Opening your pack</h1>
            <p className="subtitle" aria-live="polite">
              {STAGES[screen.stage]}
            </p>
          </div>
        </main>
      </div>
    );
  }

  const rip = {
    label: pack
      ? wallet && needMore !== undefined
        ? `Need ${formatUsdc(needMore)} more`
        : `Rip · $${pack.price}`
      : "Rip",
    disabled: busy || leaving || (wallet !== undefined && !afford),
    onRip: ripPackNow,
    hint:
      wallet && needMore !== undefined ? (
        <p className="muted pack-hint">
          This pack costs ${pack?.price}. Your balance is{" "}
          {balance !== undefined ? formatUsdc(balance) : "unknown"}.
        </p>
      ) : undefined,
  };

  const devnet = wallet ? (
    <div className="devnet">
      <span className="tag">Devnet</span>
      <span>{balance !== undefined ? `Balance ${formatUsdc(balance)}` : "Reading balance"}</span>
      {process.env.NEXT_PUBLIC_NETWORK !== "mainnet" ? (
        sol !== undefined && sol < 5_000_000n ? (
          <button
            type="button"
            className="btn secondary small"
            onClick={getStarter}
            disabled={busy || funding}
          >
            {funding ? "Getting starter funds" : "Get starter funds"}
          </button>
        ) : (
          <button type="button" className="btn secondary small" onClick={getUsdc} disabled={busy}>
            Get {FAUCET_USDC.toString()} devnet USDC
          </button>
        )
      ) : null}
      {process.env.NEXT_PUBLIC_NETWORK !== "mainnet" && wallet.name === "Demo wallet" ? (
        <p className="muted demo-note">
          Demo wallet: a throwaway devnet wallet kept in this browser, with no real value.{" "}
          <button type="button" className="link" onClick={forgetDemo}>
            Forget it
          </button>
        </p>
      ) : null}
    </div>
  ) : null;

  if (view === "pack") {
    // The pack's own address names the pack; the list only supplies its facts.
    const named = packs?.find((p) => p.code === initialPackCode);
    return (
      <PackDetailScreen
        pack={named}
        loading={packs === undefined && !packsError}
        rip={rip}
        devnet={devnet}
        error={error}
      />
    );
  }

  return (
    <PackScreen
      packs={packs}
      packsError={packsError}
      onRetryPacks={() => void loadPacks()}
      index={index}
      onIndex={setIndex}
      onOpen={(opened) => router.push(packPath(opened.code))}
      collect={<Collect amount={claimable} busy={busy} onCollect={collect} />}
      rip={rip}
      devnet={devnet}
      error={error}
      leaving={leaving}
    />
  );
}
