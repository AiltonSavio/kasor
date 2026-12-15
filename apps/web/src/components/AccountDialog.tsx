"use client";

import { useEffect, useReducer } from "react";
import { accountMenuReducer, COPIED_MS, copyAddress, initialMenu } from "@/lib/accountMenu";
import { useUsdcBalance } from "@/lib/data/wallet";
import { formatUsdc } from "@/lib/money";
import { AccountHead } from "./AccountHead";
import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { Num } from "./Num";
import { BALANCE_UNREAD, MAINNET, useFunds } from "./useFunds";
import { useWallet } from "./WalletContext";

export function AccountDialog() {
  const { wallet, chooseWallet, accountOpen, accountShowsAddress, closeAccount } = useWallet();
  const funds = useFunds(accountOpen);
  const { busy, starter, faucet, fundingAction, faucetAmount } = funds;
  const usdc = useUsdcBalance(wallet?.address, accountOpen);
  const balance = usdc.balance;
  // The last visit's balance, from the device, while this visit's read is on its way.
  const lastVisit = balance === undefined ? usdc.saved : undefined;
  const error = funds.error ?? (usdc.failed ? BALANCE_UNREAD : undefined);
  const [menu, dispatch] = useReducer(accountMenuReducer, initialMenu);

  useEffect(() => {
    dispatch({ type: accountOpen ? "open" : "close" });
    if (accountOpen && accountShowsAddress) dispatch({ type: "blocked" });
  }, [accountOpen, accountShowsAddress]);

  useEffect(() => {
    if (!menu.copied) return;
    const t = setTimeout(() => dispatch({ type: "copy-fade" }), COPIED_MS);
    return () => clearTimeout(t);
  }, [menu.copied]);

  const copy = async () => {
    if (!wallet) return;
    dispatch({ type: await copyAddress(wallet.address, navigator.clipboard) });
  };

  const disconnect = () => {
    dispatch({ type: "disconnect" });
    closeAccount();
    chooseWallet(undefined);
  };

  return (
    <Dialog open={accountOpen && wallet !== undefined} title="Account" onClose={closeAccount}>
      {wallet ? (
        <div className="account">
          <AccountHead
            address={wallet.address}
            devnet={!MAINNET}
            copied={menu.copied}
            blocked={menu.blocked}
            onCopy={copy}
          />
          <div className={`account-balance${lastVisit !== undefined ? " refreshing" : ""}`}>
            <span className="stat-label">
              USDC balance
              {lastVisit !== undefined ? <span className="stat-refreshing"> · Refreshing</span> : null}
            </span>
            <span className="stat-value account-value">
              {balance !== undefined ? (
                <Num value={formatUsdc(balance)} />
              ) : lastVisit !== undefined ? (
                <Num value={formatUsdc(lastVisit)} />
              ) : (
                "Reading"
              )}
            </span>
          </div>
          {fundingAction === "starter" ? (
            <Button variant="primary" onClick={starter} disabled={busy} pending={busy}>
              {busy ? "Getting starter funds" : "Get starter funds"}
            </Button>
          ) : fundingAction === "faucet" ? (
            <Button variant="primary" onClick={faucet} pending={busy}>
              Get {faucetAmount.toString()} devnet USDC
            </Button>
          ) : null}
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
          <Button variant="quiet" size="text" className="account-out" disabled={busy} onClick={disconnect}>
            Disconnect
          </Button>
        </div>
      ) : null}
    </Dialog>
  );
}
