"use client";

import type { Wallet } from "@wallet-standard/base";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Machine } from "@/lib/cc";
import {
  buildFaucetTransaction,
  type DrawLimits,
  readDrawLimits,
  sendAndConfirm,
  usdcBalance,
} from "@/lib/chain";
import { FAUCET_USDC, PACK_TYPES } from "@/lib/config";
import { describeError, loadMachines, type Reveal, type RipStage, ripPack, sellCard } from "@/lib/flow";
import { formatUsdc, maxDraw } from "@/lib/money";
import { connectDevWallet, DEV_WALLET_ENABLED } from "@/lib/wallet/dev";
import { connectStandardWallet, listStandardWallets, onWalletsChange } from "@/lib/wallet/standard";
import type { AppWallet } from "@/lib/wallet/types";
import { Art } from "./Art";

type Screen =
  | { name: "start" }
  | { name: "ripping"; stage: RipStage }
  | { name: "reveal"; reveal: Reveal; selling?: boolean }
  | { name: "sold"; reveal: Reveal; received: bigint };

const STAGES: Record<RipStage, string> = {
  paying: "Paying for the pack",
  opening: "Opening the pack",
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
    return (
      <main className="screen">
        <Header title="Card sold" subtitle={`You receive ${formatUsdc(screen.received)}`} />
        <Art image={card.imageUrl} name={card.name} dim chip={`Sold for ${formatUsdc(screen.received)}`} />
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
        <Header title="Opening your pack" subtitle={STAGES[screen.stage]} live />
        <Art spin />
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

function Header({ title, subtitle, live }: { title: string; subtitle?: string; live?: boolean }) {
  const long = title.length > 18;
  return (
    <header className="head">
      <h1 className={long ? "title long" : "title"}>{title}</h1>
      {subtitle ? (
        <p className="subtitle" aria-live={live ? "polite" : undefined}>
          {subtitle}
        </p>
      ) : null}
    </header>
  );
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
  const [limits, setLimits] = useState<DrawLimits>();
  useEffect(() => {
    readDrawLimits().then(setLimits);
  }, []);
  const price = formatUsdc(reveal.buyback);
  const draw = limits ? formatUsdc(maxDraw(reveal.buyback, limits.maxDrawBps, limits.maxLoan)) : undefined;

  return (
    <main className="screen">
      <Header title={reveal.card.name} subtitle={`Buyback Price ${price}`} />
      <Art image={reveal.card.imageUrl} name={reveal.card.name} />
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
          <span className="sub">{draw ? `Draw up to ${draw}` : " "}</span>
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

  return (
    <main className="screen">
      <div className="topbar">
        <span className="tag">Devnet</span>
        {wallet ? (
          <button type="button" className="link" onClick={() => onWallet(undefined)}>
            {wallet.name} {short}
          </button>
        ) : null}
      </div>
      <Header
        title={wallet && machine ? `Rip a $${machine.price} pack` : "Rip a pack"}
        subtitle={wallet && balance !== undefined ? `Balance ${formatUsdc(balance)}` : undefined}
      />
      <Art />
      <div className="actions">
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        {wallet ? (
          <>
            <button type="button" className="btn secondary" onClick={getUsdc} disabled={busy}>
              Get {FAUCET_USDC.toString()} devnet USDC
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={busy || !afford}
              onClick={() => onRip(PACK_TYPES)}
            >
              {machine ? `Rip a $${machine.price} pack` : "Rip a pack"}
            </button>
          </>
        ) : (
          <>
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
          </>
        )}
      </div>
    </main>
  );
}
