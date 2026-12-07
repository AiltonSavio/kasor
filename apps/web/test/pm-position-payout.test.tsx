// @vitest-environment happy-dom
import { PublicKey } from "@solana/web3.js";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, type Root } from "./helpers/dataRoot";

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
  readMarket: (_key: unknown, m: { winningSide: number }) => ({
    title: "Even?",
    winner: m.winningSide,
    start: 0,
    end: 1_000,
    last: 0,
    yes: 10_000_000,
    no: 10_000_000,
    liquidity: 120_000,
  }),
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
  expect(host.querySelector(".pos-card-result")?.textContent).toBe("Won");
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
  it("shows the side as claimed, with nothing to claim", async () => {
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
    expect(host.querySelector(".pos-card-result")?.textContent).toBe("Claimed");
    expect(host.querySelector("button")).toBeNull();
  });
});
