"use client";

import { formatUsdc } from "@/lib/money";
import { Button } from "./Button";
/**
 * The sandbox line at the foot of every screen: the wallet's USDC balance (mainnet only), a button for starter funds
 * or devnet USDC, and a note on the demo wallet. Absent without a wallet.
 */
import { Pending } from "./Pending";
import { MAINNET, useFunds } from "./useFunds";
import { useWallet } from "./WalletContext";

export function DevnetStrip() {
  const { wallet, chooseWallet } = useWallet();
  const { balance, busy, error, starter, faucet, fundingAction, faucetAmount } = useFunds();

  const forget = async () => {
    const { forgetDemoWallet } = await import("@/lib/wallet/demo");
    forgetDemoWallet();
    chooseWallet(undefined);
  };

  if (!wallet) return null;
  return (
    <div className="devnet">
      {MAINNET ? (
        <span>{balance !== undefined ? `Balance ${formatUsdc(balance)}` : "Reading balance"}</span>
      ) : null}
      {fundingAction === "starter" ? (
        <Button size="small" onClick={starter} disabled={busy}>
          {busy ? <Pending>Getting starter funds</Pending> : "Get starter funds"}
        </Button>
      ) : fundingAction === "faucet" ? (
        <Button size="small" onClick={faucet} disabled={busy}>
          Get {faucetAmount.toString()} devnet USDC
        </Button>
      ) : null}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {!MAINNET && wallet.name === "Demo wallet" ? (
        <p className="muted demo-note">
          Demo wallet: a throwaway devnet wallet kept in this browser, with no real value.{" "}
          <button type="button" className="link" onClick={forget}>
            Forget it
          </button>
        </p>
      ) : null}
    </div>
  );
}
