"use client";

import type { Wallet } from "@wallet-standard/base";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Machine } from "@/lib/cc";
import {
  buildFaucetTransaction,
  type LimitsRead,
  readLimits,
  sendAndConfirm,
  usdcBalance,
} from "@/lib/chain";
import { FAUCET_USDC, PACK_TYPES } from "@/lib/config";
import { describeError, loadMachines, type Reveal, type RipStage, ripPack, sellCard } from "@/lib/flow";
import { formatUsdc, maxDraw } from "@/lib/money";
import { connectDevWallet, DEV_WALLET_ENABLED } from "@/lib/wallet/dev";
import { connectStandardWallet, listStandardWallets, onWalletsChange } from "@/lib/wallet/standard";
import type { AppWallet } from "@/lib/wallet/types";
import { Badge } from "./Badge";
import { Home } from "./Home";
import { Stage } from "./Stage";

type Screen =
  | { name: "start" }
  | { name: "ripping"; stage: RipStage }
  | { name: "reveal"; reveal: Reveal; selling?: boolean }
  | { name: "sold"; reveal: Reveal; received: bigint };

const STAGES: Record<RipStage, string> = {
  paying: "Waiting for your approval, then paying",
  opening: "Collector Crypt is drawing your Card",
  pricing: "Reading the Buyback Price",
};

export function App() {
  const [wallet, setWallet] = useState<AppWallet>();
  const [screen, setScreen] = useState<Screen>({ name: "start" });
  const [error, setError] = useState<string>();

  const fail = useCallback((e: unknown) => setError(describeError(e)), []);

  if (screen.name === "reveal") {
    return (
      <RevealScreen
        reveal={screen.reveal}
        selling={screen.selling}
        error={error}
        wallet={wallet}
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
        <Stage>
          <div className="slab-empty" />
        </Stage>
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
      onWallet={setWallet}
      error={error}
      setError={setError}
      onRip={async (packTypes) => {
        if (!wallet) return;
        setError(undefined);
        setScreen({ name: "ripping", stage: "paying" });
        try {
          const reveal = await ripPack(wallet, packTypes, (stage) => setScreen({ name: "ripping", stage }));
          setScreen({ name: "reveal", reveal });
        } catch (e) {
          fail(e);
          setScreen({ name: "start" });
        }
      }}
    />
  );
}

function CardImage({ url, name, dim }: { url?: string; name: string; dim?: boolean }) {
  if (!url) return <div className="slab-empty" />;
  // biome-ignore lint/performance/noImgElement: the Player's own Card, shown as Collector Crypt serves it
  return <img className={dim ? "slab dim" : "slab"} src={url} alt={name} />;
}

export function RevealScreen({
  reveal,
  selling,
  error,
  wallet,
  onKeep,
  onSell,
}: {
  reveal: Reveal;
  selling?: boolean;
  error?: string;
  wallet?: AppWallet;
  onKeep: () => void;
  onSell: () => void;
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
        <button type="button" className="btn primary two-line" disabled={selling}>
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
  onRip,
}: {
  wallet?: AppWallet;
  onWallet: (wallet: AppWallet | undefined) => void;
  error?: string;
  setError: (message: string | undefined) => void;
  onRip: (packTypes: string[]) => void;
}) {
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [machine, setMachine] = useState<Machine>();
  const [balance, setBalance] = useState<bigint>();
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
  useEffect(() => {
    loadMachines().then(
      (m) => setMachine(m[0]),
      () => setMachine(undefined),
    );
  }, []);
  const refreshBalance = useCallback(async () => {
    if (wallet) setBalance(await usdcBalance(wallet.address));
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

  const getUsdc = useCallback(async () => {
    if (!wallet) return;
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

  const price = machine ? BigInt(machine.price) * 1_000_000n : undefined;
  const short = useMemo(
    () => (wallet ? `${wallet.address.slice(0, 4)}…${wallet.address.slice(-4)}` : ""),
    [wallet],
  );
  const afford = balance !== undefined && price !== undefined && balance >= price;
  const [connectOpen, setConnectOpen] = useState(false);

  const bar = wallet ? (
    <button
      type="button"
      className="pill"
      onClick={() => onWallet(undefined)}
      aria-label={`Disconnect ${wallet.name}`}
    >
      {short}
    </button>
  ) : (
    <button
      type="button"
      className="pill"
      onClick={() => setConnectOpen((open) => !open)}
      aria-expanded={connectOpen}
    >
      Connect wallet
    </button>
  );

  const actions = (
    <>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {!wallet && connectOpen ? (
        <div className="connect">
          {wallets.map((w) => (
            <button
              key={w.name}
              type="button"
              className="btn secondary"
              disabled={busy}
              onClick={() => connect(() => connectStandardWallet(w))}
            >
              Connect {w.name}
            </button>
          ))}
          {DEV_WALLET_ENABLED && devAvailable ? (
            <button
              type="button"
              className="btn secondary"
              disabled={busy}
              onClick={() => connect(connectDevWallet)}
            >
              Use dev wallet (devnet only)
            </button>
          ) : null}
          {wallets.length === 0 && !devAvailable ? <p className="error">No Solana wallet found</p> : null}
        </div>
      ) : null}
      <button
        type="button"
        className="btn primary"
        disabled={busy || (wallet !== undefined && !afford)}
        onClick={() => (wallet ? onRip(PACK_TYPES) : setConnectOpen(true))}
      >
        Rip a pack
      </button>
      {wallet ? (
        <div className="devnet">
          <span className="tag">Devnet</span>
          <span>
            {machine ? `$${machine.price} pack` : "Pack"}
            {balance !== undefined ? ` · Balance ${formatUsdc(balance)}` : ""}
          </span>
          <button type="button" className="btn secondary small" onClick={getUsdc} disabled={busy}>
            Get {FAUCET_USDC.toString()} devnet USDC
          </button>
        </div>
      ) : null}
    </>
  );

  return <Home bar={bar} actions={actions} />;
}
