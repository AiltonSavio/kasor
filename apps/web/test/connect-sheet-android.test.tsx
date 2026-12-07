// @vitest-environment happy-dom
// On an Android phone's browser, where no wallet is injected, Connect wallet offers the phone's wallets through Mobile Wallet
// Adapter instead of saying none was found. The sheet registers it itself: nothing else on the page does.
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectDialog } from "../src/components/ConnectDialog";
import { useWallet, WalletProvider } from "../src/components/WalletContext";
import { createRoot, type Root } from "./helpers/dataRoot";

vi.mock("../src/lib/wallet/dev", () => ({
  DEV_WALLET_ENABLED: false,
  connectDevWallet: async () => undefined,
}));

const ANDROID_CHROME =
  "Mozilla/5.0 (Linux; Android 15; Seeker) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36";

let host: HTMLElement;
let root: Root;
let openConnect: () => void;

function Grab() {
  openConnect = useWallet().openConnect;
  return null;
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
  Object.defineProperty(navigator, "userAgent", { value: ANDROID_CHROME, configurable: true });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe("Connect wallet in an Android browser", () => {
  it("offers the phone's wallets through Mobile Wallet Adapter", async () => {
    await act(async () =>
      root.render(
        <WalletProvider>
          <Grab />
          <ConnectDialog />
        </WalletProvider>,
      ),
    );
    await act(async () => openConnect());
    // The sheet loads the adapter on demand: a cold import took 3.4 s on a loaded laptop, past `waitFor`'s 1 s default.
    await vi.waitFor(
      () =>
        expect([...host.querySelectorAll(".wallet-row .wallet-name")].map((n) => n.textContent)).toEqual([
          "Wallet app on this phone",
        ]),
      { timeout: 15_000 },
    );
    expect(host.textContent).not.toContain("No Solana wallet found");
  });
});
