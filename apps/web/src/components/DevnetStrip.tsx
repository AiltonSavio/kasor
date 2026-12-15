"use client";

import { DEMO_WALLET_NAME } from "@/lib/wallet/names";
import { Button } from "./Button";
import { MAINNET, useFunds } from "./useFunds";
import { useShownNetwork, useShowsDevnetFunds } from "./useNav";
import { useWallet } from "./WalletContext";

export function DevnetStrip() {
  const show = useShowsDevnetFunds();
  const network = useShownNetwork();
  return MAINNET || network === "mainnet" || !show ? null : <DevnetLine />;
}

function DevnetLine() {
  const { wallet, chooseWallet } = useWallet();
  const { busy, error, starter, faucet, fundingAction, faucetAmount } = useFunds();

  const forget = async () => {
    const { forgetDemoWallet } = await import("@/lib/wallet/demo");
    forgetDemoWallet();
    chooseWallet(undefined);
  };

  if (!wallet) return null;
  return (
    <div className="devnet">
      {fundingAction === "starter" ? (
        <Button size="small" onClick={starter} disabled={busy} pending={busy}>
          {busy ? "Getting starter funds" : "Get starter funds"}
        </Button>
      ) : fundingAction === "faucet" ? (
        <Button size="small" onClick={faucet} pending={busy}>
          Get {faucetAmount.toString()} devnet USDC
        </Button>
      ) : null}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {wallet.name === DEMO_WALLET_NAME ? (
        <p className="muted demo-note">
          Demo wallet: a throwaway devnet wallet kept in this browser, with no real value.{" "}
          <button type="button" className="link" disabled={busy} onClick={forget}>
            Forget it
          </button>
        </p>
      ) : null}
    </div>
  );
}
