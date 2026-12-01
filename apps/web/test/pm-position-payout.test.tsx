// @vitest-environment happy-dom
// Ticket 46 review: while the Loan is open its winnings are taken with the Repay, from the result panel, so the position shows no
// second payout button that would pay the wallet and leave the debt open. Once the Loan has closed the payout is here again.
import { PublicKey } from "@solana/web3.js";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const OWNER = "8t1HPACHppYEVcrzYqYw71MwYFZXC6jtmL54phdksAvf";
const hoisted = vi.hoisted(() => ({ balance: 9_510_419 }));
vi.mock("../src/lib/pm/settings", () => ({
  marketClient: async () => ({
    fetchMarket: async () => ({
      yesMint: new PublicKey("HXwJf69rcXr4jB7Csk4CxP1hvnVcTfuC9GLvKPSDSvtA"),
      noMint: new PublicKey("2WEVtidcgy98j6eh87N1FvNkv2PdAY5d23bp2nEGKFKs"),
      winningSide: 1,
      endTs: { toNumber: () => 100 },
    }),
  }),
}));
vi.mock("../src/lib/pm/client", () => ({
  balance: async () => hoisted.balance,
  readMarket: () => ({ title: "Even?" }),
}));
vi.mock("../src/components/WalletContext", () => ({ useWallet: () => ({ wallet: { address: OWNER } }) }));

import { PmPosition } from "../src/components/PmPosition";

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  hoisted.balance = 9_510_419;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function payoutButtons(payoutHere?: boolean) {
  await act(async () => {
    root.render(
      <PmPosition
        position={{
          market: "4x4LvrBgN4PWoXWqnmgtMZFSAb8SivsmnoN4S4godmFy",
          side: "yes",
          title: "Even?",
          owner: OWNER,
        }}
        {...(payoutHere === undefined ? {} : { payoutHere })}
      />,
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  expect(host.textContent).toContain("Your side won.");
  return [...host.querySelectorAll("button")].filter((b) => b.textContent?.includes("$9.51"));
}

describe("a winning position's own payout", () => {
  it("is not offered while its Loan is open", async () => {
    expect(await payoutButtons(false)).toHaveLength(0);
  });

  it("is offered once the Loan has closed, as before", async () => {
    expect(await payoutButtons()).toHaveLength(1);
  });
});

describe("a winning side with nothing left to take", () => {
  it("says no winning tokens are left, and that an open Loan still needs repaying", async () => {
    hoisted.balance = 0;
    await act(async () => {
      root.render(
        <PmPosition
          position={{
            market: "4x4LvrBgN4PWoXWqnmgtMZFSAb8SivsmnoN4S4godmFy",
            side: "yes",
            title: "Even?",
            owner: OWNER,
          }}
          payoutHere={false}
        />,
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(host.textContent).toContain("No winning tokens of this market are left in this wallet to take.");
    expect(host.textContent).toContain("This Card's Loan still needs repaying.");
  });
});
