"use client";

import { address } from "@solana/kit";
import type { Wallet } from "@wallet-standard/base";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { approvalLine } from "@/lib/approval";
import { plainAttestMessage } from "@/lib/attestMessages";
import { drawRange } from "@/lib/borrow";
import { CcError } from "@/lib/cc";
import {
  buildFaucetTransaction,
  type LimitsRead,
  readLimits,
  sendAndConfirm,
  solBalance,
  usdcBalance,
} from "@/lib/chain";
import { collectClaim, readClaimBalance } from "@/lib/claim";
import { FAUCET_USDC } from "@/lib/config";
import { requestAttestedDraw, requestCustodyQuote, signAndSendDraw } from "@/lib/draw";
import { describeError, emptyPackMessage, type Reveal, type RipStage, ripPack, sellCard } from "@/lib/flow";
import { formatUsdc, maxDraw } from "@/lib/money";
import { accentFor, type Pack } from "@/lib/packs";
import { fetchSolPrice, fillTrade, requestSimulatedTrade, saveTrade } from "@/lib/trade";
import { deposit, reclaimUndrawn } from "@/lib/txs";
import { type LoanItem, useYours } from "@/lib/useYours";
import { connectDevWallet, DEV_WALLET_ENABLED } from "@/lib/wallet/dev";
import { walletRows } from "@/lib/wallet/rows";
import { connectStandardWallet, listStandardWallets, onWalletsChange } from "@/lib/wallet/standard";
import type { AppWallet } from "@/lib/wallet/types";
import { Badge } from "./Badge";
import { CardImage } from "./CardImage";
import { Collect } from "./Collect";
import { Dialog } from "./Dialog";
import { PackArt } from "./PackArt";
import { PackScreen } from "./PackScreen";
import { Sheet, type SheetChoice } from "./Sheet";
import { Stage } from "./Stage";
import { useWallet } from "./WalletContext";
import { Yours } from "./Yours";

type Screen =
  | { name: "start" }
  | { name: "ripping"; stage: RipStage; pack?: Pack }
  | { name: "reveal"; reveal: Reveal; selling?: boolean }
  | { name: "sold"; reveal: Reveal; received: bigint }
  | { name: "sheet"; reveal: Reveal; resume: boolean }
  | { name: "deposited"; reveal: Reveal; message?: string };

const STAGES: Record<RipStage, string> = {
  paying: "Waiting for your approval, then paying",
  opening: "Collector Crypt is drawing your Card",
  pricing: "Reading the Buyback Price",
};

export function App() {
  const { wallet, chooseWallet } = useWallet();
  const [screen, setScreen] = useState<Screen>({ name: "start" });
  const [error, setError] = useState<string>();

  const fail = useCallback((e: unknown) => setError(describeError(e)), []);
  const router = useRouter();
  const { yours, error: yoursError, refresh } = useYours(wallet?.address);
  const [limits, setLimits] = useState<LimitsRead>();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string>();
  const [leaving, setLeaving] = useState(false);
  const [claimable, setClaimable] = useState<bigint>(0n);
  useEffect(() => {
    readLimits().then(setLimits);
  }, []);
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
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  /** The Deposit, the Quote, the Attestor's signature, the Draw and the trade. Stops at the first thing that fails. */
  const borrow = async (reveal: Reveal, resume: boolean, choice: SheetChoice) => {
    if (!wallet || !limits) return;
    const card = address(reveal.card.address);
    let deposited = resume;
    setBusy(true);
    setError(undefined);
    try {
      if (!resume) {
        setProgress(approvalLine(wallet.name, "Deposit"));
        await deposit(wallet, card);
        deposited = true;
      }
      setProgress("Asking Collector Crypt for a Quote that names the Custody");
      const quote = await requestCustodyQuote(card);
      const range = drawRange(BigInt(quote.price), limits.limits);
      if (!range || choice.principal > range.max) {
        throw new Error("The Quote's price allows a smaller Draw. Go back and choose a smaller amount.");
      }
      setProgress("Asking the Attestor to sign the Draw");
      const attested = await requestAttestedDraw({
        card,
        player: wallet.address,
        principal: choice.principal,
        quote,
      });
      if (!attested.ok) throw new Error(plainAttestMessage(attested));
      setProgress(approvalLine(wallet.name, "Draw"));
      await signAndSendDraw(wallet, attested.transaction, BigInt(attested.lastValidBlockHeight));
      setProgress("Placing the simulated trade");
      const requested = requestSimulatedTrade({
        card,
        side: choice.side,
        leverage: choice.leverage,
        collateral: choice.principal,
        now: Date.now(),
      });
      saveTrade(requested);
      try {
        saveTrade(fillTrade(requested, await fetchSolPrice(), Date.now()));
      } catch {
        // the Loan screen fills the order when it can read a price
      }
      void refresh();
      router.push(`/loan/${card}`);
    } catch (e) {
      const message = describeError(e);
      if (deposited) {
        void refresh();
        setScreen({ name: "deposited", reveal, message });
      } else {
        setError(message);
      }
    } finally {
      setBusy(false);
      setProgress(undefined);
    }
  };

  const returnCard = async (reveal: Reveal) => {
    if (!wallet) return;
    setBusy(true);
    setError(undefined);
    try {
      await reclaimUndrawn(wallet, address(reveal.card.address));
      await refresh();
      setScreen({ name: "start" });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const revealOf = (item: LoanItem): Reveal => ({
    packType: "",
    buyback: item.buyback?.available ? item.buyback.price : item.loan.floor,
    buybackEndsAt: item.buyback?.available
      ? item.buyback.expiresAt
      : new Date(Number(item.loan.windowEnd) * 1000),
    card: {
      address: item.card.address,
      name: item.card.name,
      imageUrl: item.card.imageUrl,
      insuredValue: undefined,
      rarity: undefined,
    },
  });

  if (screen.name === "reveal") {
    return (
      <RevealScreen
        reveal={screen.reveal}
        selling={screen.selling}
        error={error}
        wallet={wallet}
        onBorrow={() => {
          setError(undefined);
          setScreen({ name: "sheet", reveal: screen.reveal, resume: false });
        }}
        onKeep={() => {
          setError(undefined);
          setScreen({ name: "start" });
        }}
        onSell={async () => {
          if (!wallet) return;
          setError(undefined);
          setScreen({ name: "reveal", reveal: screen.reveal, selling: true });
          try {
            const { refund } = await sellCard(wallet, screen.reveal.card.address);
            setScreen({ name: "sold", reveal: screen.reveal, received: refund });
          } catch (e) {
            fail(e);
            setScreen({ name: "reveal", reveal: screen.reveal });
          }
        }}
      />
    );
  }

  if (screen.name === "sheet" && limits) {
    const { reveal, resume } = screen;
    return (
      <Sheet
        reveal={reveal}
        limits={limits.limits}
        busy={busy}
        progress={progress}
        error={error}
        onBorrow={(choice) => borrow(reveal, resume, choice)}
        onBack={() => {
          setError(undefined);
          setScreen(resume ? { name: "deposited", reveal } : { name: "reveal", reveal });
        }}
      />
    );
  }

  if (screen.name === "deposited") {
    const { reveal } = screen;
    return (
      <main className="screen">
        <Stage badge={<Badge label="Buyback Price" amount={formatUsdc(reveal.buyback)} />}>
          <CardImage url={reveal.card.imageUrl} name={reveal.card.name} />
        </Stage>
        <div className="below">
          <h1 className="title">Card deposited</h1>
          <p className="subtitle">
            Your Card is in its Custody and nothing is owed. You can take it back at any time.
          </p>
        </div>
        <div className="actions">
          {screen.message ? (
            <p className="error" role="alert">
              {screen.message}
            </p>
          ) : null}
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
          <button
            type="button"
            className="btn primary"
            disabled={busy}
            onClick={() => setScreen({ name: "sheet", reveal, resume: true })}
          >
            Continue
          </button>
          <button type="button" className="btn secondary" disabled={busy} onClick={() => returnCard(reveal)}>
            {busy ? "Returning the Card" : "Return the Card"}
          </button>
        </div>
      </main>
    );
  }

  if (screen.name === "sold") {
    const { card } = screen.reveal;
    const received = formatUsdc(screen.received);
    return (
      <main className="screen">
        <Stage badge={<Badge label="Sold for" amount={received} />}>
          <CardImage url={card.imageUrl} name={card.name} dim />
        </Stage>
        <div className="below center">
          <h1 className="title">Card sold</h1>
          <p className="subtitle">You receive {received}</p>
        </div>
        <div className="actions">
          <button type="button" className="btn primary" onClick={() => setScreen({ name: "start" })}>
            Done
          </button>
        </div>
      </main>
    );
  }

  if (screen.name === "ripping") {
    return (
      <main className="screen">
        <div className="ripping-pack">
          {screen.pack ? (
            <PackArt pack={screen.pack} accent={accentFor(screen.pack.price)} />
          ) : (
            <div className="slab-empty" />
          )}
        </div>
        <div className="below center">
          <h1 className="title">Opening your pack</h1>
          <p className="subtitle" aria-live="polite">
            {STAGES[screen.stage]}
          </p>
        </div>
        <div className="actions" />
      </main>
    );
  }

  return (
    <Start
      wallet={wallet}
      onWallet={chooseWallet}
      error={error ?? yoursError}
      setError={setError}
      collect={<Collect amount={claimable} busy={busy} onCollect={collect} />}
      yours={
        !wallet ? null : !yours ? (
          <p className="muted">Reading your Cards</p>
        ) : yours.loans.length === 0 && yours.held.length === 0 ? (
          <p className="muted">You have no Cards waiting for a decision.</p>
        ) : (
          <Yours
            loans={yours.loans}
            held={yours.held}
            busy={busy}
            onOpen={(reveal) => setScreen({ name: "reveal", reveal })}
            onContinue={(item) => setScreen({ name: "sheet", reveal: revealOf(item), resume: true })}
            onReturn={(item) => returnCard(revealOf(item))}
          />
        )
      }
      leaving={leaving}
      onPackEmpty={(chosen) => {
        void fetch("/api/packs", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ code: chosen.code }),
        }).catch(() => undefined);
      }}
      onRip={async (chosen) => {
        if (!wallet) return;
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
          setScreen({ name: "reveal", reveal });
        } catch (e) {
          if (e instanceof CcError && e.machineEmpty) setError(emptyPackMessage(chosen.name));
          else fail(e);
          setScreen({ name: "start" });
        }
      }}
    />
  );
}

export function RevealScreen({
  reveal,
  selling,
  error,
  wallet,
  onKeep,
  onSell,
  onBorrow,
}: {
  reveal: Reveal;
  selling?: boolean;
  error?: string;
  wallet?: AppWallet;
  onKeep: () => void;
  onSell: () => void;
  onBorrow?: () => void;
}) {
  const [limits, setLimits] = useState<LimitsRead>();
  useEffect(() => {
    readLimits().then(setLimits);
  }, []);
  const price = formatUsdc(reveal.buyback);
  const draw = limits
    ? formatUsdc(maxDraw(reveal.buyback, limits.limits.maxDrawBps, limits.limits.maxLoan))
    : undefined;

  return (
    <main className="screen">
      <Stage badge={<Badge label="Buyback Price" amount={price} />}>
        <CardImage url={reveal.card.imageUrl} name={reveal.card.name} />
      </Stage>
      <div className="below">
        <h1 className={reveal.card.name.length > 18 ? "title long" : "title"}>{reveal.card.name}</h1>
      </div>
      <div className="actions">
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="row">
          <button type="button" className="btn secondary" onClick={onKeep} disabled={selling}>
            Keep
          </button>
          <button type="button" className="btn secondary" onClick={onSell} disabled={selling || !wallet}>
            {selling ? "Selling" : `Sell for ${price}`}
          </button>
        </div>
        <button
          type="button"
          className="btn primary two-line"
          disabled={selling || !wallet}
          onClick={onBorrow}
        >
          Borrow and trade
          <span className="sub">{draw ? `Draw up to ${draw}` : "\u00a0"}</span>
        </button>
      </div>
    </main>
  );
}

function Start({
  wallet,
  onWallet,
  error,
  setError,
  yours,
  collect,
  leaving,
  onRip,
  onPackEmpty,
}: {
  wallet?: AppWallet;
  onWallet: (wallet: AppWallet | undefined) => void;
  error?: string;
  setError: (message: string | undefined) => void;
  yours: ReactNode;
  collect: ReactNode;
  leaving: boolean;
  onRip: (pack: Pack) => void;
  onPackEmpty: (pack: Pack) => void;
}) {
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [packs, setPacks] = useState<Pack[]>();
  const [packsError, setPacksError] = useState(false);
  const [index, setIndex] = useState(0);
  const [balance, setBalance] = useState<bigint>();
  const [sol, setSol] = useState<bigint>();
  const [funding, setFunding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [devAvailable, setDevAvailable] = useState(false);

  useEffect(() => {
    setWallets(listStandardWallets());
    return onWalletsChange(() => setWallets(listStandardWallets()));
  }, []);
  useEffect(() => {
    if (DEV_WALLET_ENABLED) {
      fetch("/api/dev-wallet").then(
        (r) => setDevAvailable(r.ok),
        () => setDevAvailable(false),
      );
    }
  }, []);
  const loadPacks = useCallback(async () => {
    setPacksError(false);
    try {
      const res = await fetch("/api/packs");
      const body = (await res.json()) as { packs?: Pack[] };
      if (!res.ok || !body.packs) throw new Error("no packs");
      const list = body.packs;
      setPacks(list);
      setIndex((i) => Math.min(i, Math.max(0, list.length - 1)));
    } catch {
      setPacks(undefined);
      setPacksError(true);
    }
  }, []);
  useEffect(() => {
    void loadPacks();
  }, [loadPacks]);

  const refreshBalance = useCallback(async () => {
    if (wallet) {
      setBalance(await usdcBalance(wallet.address));
      setSol(await solBalance(wallet.address));
    }
  }, [wallet]);
  useEffect(() => {
    setBalance(undefined);
    refreshBalance().catch(() => setError("Could not read your USDC balance. Try again in a moment."));
  }, [refreshBalance, setError]);

  const connect = useCallback(
    async (connector: () => Promise<AppWallet | undefined>) => {
      setBusy(true);
      setError(undefined);
      try {
        onWallet(await connector());
      } catch (e) {
        setError(describeError(e));
      } finally {
        setBusy(false);
      }
    },
    [onWallet, setError],
  );

  /** Devnet sandbox: asks the server for starter SOL and USDC for this wallet. */
  const getStarter = useCallback(
    async (target: AppWallet) => {
      if (process.env.NEXT_PUBLIC_NETWORK === "mainnet") return;
      setFunding(true);
      setError(undefined);
      try {
        const { requestStarterFunds } = await import("@/lib/drip");
        const r = await requestStarterFunds(target.address);
        if (!r.ok) setError(r.message);
        setBalance(await usdcBalance(target.address));
        setSol(await solBalance(target.address));
      } finally {
        setFunding(false);
      }
    },
    [setError],
  );

  const tryDemo = useCallback(async () => {
    if (process.env.NEXT_PUBLIC_NETWORK === "mainnet") return;
    setBusy(true);
    setError(undefined);
    try {
      const { openDemoWallet } = await import("@/lib/wallet/demo");
      const demo = await openDemoWallet();
      onWallet(demo);
      const [usdc, lamports] = await Promise.all([usdcBalance(demo.address), solBalance(demo.address)]);
      if (usdc === 0n && lamports === 0n) await getStarter(demo);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  }, [onWallet, setError, getStarter]);

  const forgetDemo = useCallback(async () => {
    if (process.env.NEXT_PUBLIC_NETWORK === "mainnet") return;
    const { forgetDemoWallet } = await import("@/lib/wallet/demo");
    forgetDemoWallet();
    onWallet(undefined);
  }, [onWallet]);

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
  }, [wallet, refreshBalance, setError]);

  const pack = packs?.[index];
  const price = pack ? BigInt(pack.price) * 1_000_000n : undefined;
  const short = useMemo(
    () => (wallet ? `${wallet.address.slice(0, 4)}…${wallet.address.slice(-4)}` : ""),
    [wallet],
  );
  const afford = balance !== undefined && price !== undefined && balance >= price;
  const [connectOpen, setConnectOpen] = useState(false);

  const walletButton = wallet ? (
    <button
      type="button"
      className="pill"
      onClick={() => onWallet(undefined)}
      aria-label={`Disconnect ${wallet.name}`}
    >
      {short}
    </button>
  ) : (
    <button type="button" className="pill" onClick={() => setConnectOpen(true)} aria-haspopup="dialog">
      Connect wallet
    </button>
  );

  const rows = walletRows({
    detected: wallets.map((w) => ({ name: w.name, icon: w.icon })),
    devAvailable: DEV_WALLET_ENABLED && devAvailable,
    demo: process.env.NEXT_PUBLIC_NETWORK !== "mainnet",
  });
  const connectDialog = (
    <Dialog open={connectOpen && !wallet} title="Connect a wallet" onClose={() => setConnectOpen(false)}>
      {rows.length === 0 ? <p className="error">No Solana wallet found in this browser.</p> : null}
      <div className="wallet-rows">
        {rows.map((row) => {
          const action =
            row.kind === "demo"
              ? tryDemo
              : row.kind === "dev"
                ? () => connect(connectDevWallet)
                : () => {
                    const w = wallets.find((x) => x.name === row.name);
                    if (w) void connect(() => connectStandardWallet(w));
                  };
          return (
            <button
              key={`${row.kind}:${row.name}`}
              type="button"
              className="btn secondary wallet-row"
              disabled={busy}
              onClick={action}
            >
              {row.kind === "wallet" && row.icon ? (
                // biome-ignore lint/performance/noImgElement: the wallet's own icon, a data URI it supplies
                <img src={row.icon} alt="" />
              ) : null}
              {row.name}
            </button>
          );
        })}
      </div>
      {rows.some((r) => r.kind === "demo") ? (
        <p className="muted">
          A throwaway devnet wallet kept in this browser. No real value; the sandbox gives it starter funds.
        </p>
      ) : null}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
    </Dialog>
  );

  const needMore =
    price !== undefined && balance !== undefined && balance < price ? price - balance : undefined;
  const rip = {
    label: pack
      ? wallet && needMore !== undefined
        ? `Need ${formatUsdc(needMore)} more`
        : `Rip · $${pack.price}`
      : "Rip",
    disabled: busy || leaving || (wallet !== undefined && !afford),
    onRip: (chosen: Pack) => (wallet ? onRip(chosen) : setConnectOpen(true)),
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
            onClick={() => getStarter(wallet)}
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

  // A pack that ran out at rip time is dropped from the carousel and the list is read again.
  useEffect(() => {
    if (!error || !pack || error !== emptyPackMessage(pack.name)) return;
    onPackEmpty(pack);
    void loadPacks();
  }, [error, pack, onPackEmpty, loadPacks]);

  return (
    <PackScreen
      packs={packs}
      packsError={packsError}
      onRetryPacks={() => void loadPacks()}
      index={index}
      onIndex={setIndex}
      walletButton={walletButton}
      connectDialog={connectDialog}
      collect={collect}
      yours={yours}
      rip={rip}
      devnet={devnet}
      error={error}
      leaving={leaving}
    />
  );
}
