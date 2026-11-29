"use client";

import { useEffect, useReducer } from "react";
import { accountMenuReducer, COPIED_MS, copyAddress, initialMenu } from "@/lib/accountMenu";
import { formatUsdc } from "@/lib/money";
import { AccountHead } from "./AccountHead";
import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { Num } from "./Num";
import { Pending } from "./Pending";
import { MAINNET, useFunds } from "./useFunds";
import { useWallet } from "./WalletContext";

/**
 * The connected wallet's account menu: its short address with a copy icon, the USDC balance, on devnet the
 * button for starter funds, and Disconnect. Opened by the header's wallet button once a wallet is connected.
 */
export function AccountDialog() {
  const { wallet, chooseWallet, accountOpen, accountShowsAddress, closeAccount } = useWallet();
  const { balance, busy, error, starter, faucet, fundingAction, faucetAmount } = useFunds();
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
          <div className="stat-tile wide account-balance">
            <span className="stat-label">USDC balance</span>
            <span className="stat-value">
              {balance !== undefined ? <Num value={formatUsdc(balance)} /> : "Reading"}
            </span>
          </div>
          {fundingAction === "starter" ? (
            <Button variant="primary" onClick={starter} disabled={busy}>
              {busy ? <Pending>Getting starter funds</Pending> : "Get starter funds"}
            </Button>
          ) : fundingAction === "faucet" ? (
            <Button variant="primary" onClick={faucet} disabled={busy}>
              Get {faucetAmount.toString()} devnet USDC
            </Button>
          ) : null}
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
          <Button variant="quiet" size="text" className="account-out" onClick={disconnect}>
            Disconnect
          </Button>
        </div>
      ) : null}
    </Dialog>
  );
}
