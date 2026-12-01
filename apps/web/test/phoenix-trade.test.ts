// Ticket 68: the real perp trade on mainnet, on Phoenix. Ana draws $30 and picks SOL Up at 3x. Each seam below is a
// recorded Phoenix answer or a stand-in for her wallet; nothing reaches the network.
import { address, type Instruction } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { ConfirmationUnknown } from "../src/lib/chain";
import { type PhoenixTradeDeps, phoenixRefusal, placePhoenixTrade } from "../src/lib/phoenixTrade";
import register from "./fixtures/phoenix-build-register-ixs.json";
import exchange from "./fixtures/phoenix-exchange.json";
import fresh from "./fixtures/phoenix-trader-state-fresh.json";
import trading from "./fixtures/phoenix-trader-state-sol-short.json";

const ana = address(register.request.traderAuthority);
const anaUp = {
  wallet: ana,
  market: "SOL" as const,
  side: "long" as const,
  leverage: 3,
  principal: 30_000_000n,
};

/** Ana's account after her order filled: the recorded account, holding her 126 lots long at $71.40, liquidated at $47.60. */
const filled = (() => {
  const answer = structuredClone(trading);
  const main = answer.snapshot.subaccounts[0];
  if (!main) throw new Error("fixture has no main account");
  main.positions = main.positions
    .filter((p) => p.symbol === "SOL")
    .map((p) => ({
      ...p,
      basePositionLots: "126",
      entryPriceUsd: "71.4",
      virtualQuotePositionLots: "-8996400",
    }));
  const liquidation = main.margin.positions.SOL?.liquidationPrice;
  if (liquidation) Object.assign(liquidation, { value: 476_000, decimals: 4, ui: "47.6000" });
  return answer;
})();
const withoutPositions = (() => {
  const answer = structuredClone(trading);
  const main = answer.snapshot.subaccounts[0];
  if (main) main.positions = [];
  return answer;
})();

function deps(over: Partial<PhoenixTradeDeps> & { states: unknown[] }): {
  deps: PhoenixTradeDeps;
  signed: Instruction[][];
  sent: string[];
} {
  const signed: Instruction[][] = [];
  const sent: string[] = [];
  const states = [...over.states];
  const { states: _, ...rest } = over;
  return {
    signed,
    sent,
    deps: {
      traderState: async () => states.shift(),
      registerAnswer: async () => register.response,
      sendRegister: async (body) => {
        sent.push(body.transaction);
        return "onboarding-signature";
      },
      confirm: async () => {},
      exchange: async () => exchange,
      markPrice: async () => 71_010_000n,
      sign: async (instructions) => {
        signed.push(instructions);
        return new Uint8Array([signed.length]);
      },
      send: async () => "open-signature",
      ...rest,
    },
  };
}

describe("phoenixRefusal: checked before the Deposit", () => {
  it("refuses a Loan in a market where the Player already holds a Phoenix position", () => {
    expect(phoenixRefusal(trading, "SOL")).toBe(
      "You already have a SOL position on Phoenix. Choose another market, or close that position first.",
    );
  });

  it("lets a Loan through in a market the Player does not trade, and for a wallet Phoenix has never seen", () => {
    expect(phoenixRefusal(trading, "ETH")).toBeUndefined();
    expect(phoenixRefusal(fresh, "SOL")).toBeUndefined();
  });
});

describe("placePhoenixTrade", () => {
  it("opens for a wallet already on Phoenix with one approval and reads the entry back from Phoenix", async () => {
    const t = deps({ states: [withoutPositions, filled] });
    const outcome = await placePhoenixTrade(anaUp, t.deps);
    expect(t.signed).toHaveLength(1);
    expect(t.sent).toHaveLength(0);
    expect(outcome).toEqual({
      ok: true,
      signature: "open-signature",
      onboarded: false,
      position: { side: "long", lots: 126n, size: 8_996_400n, entry: 71_400_000n, liquidation: 47_600_000n },
      // The $77.41 already in her Phoenix account stays there when the trade's USDC comes back (ticket 69).
      collateralBefore: 77_406_507n,
    });
  });

  it("onboards a wallet Phoenix has never seen first: Ana signs it, Phoenix co-signs and submits it, then she signs the open", async () => {
    const t = deps({ states: [fresh, filled] });
    const outcome = await placePhoenixTrade(anaUp, t.deps);
    expect(t.signed).toHaveLength(2);
    expect(t.signed[0]?.map((ix) => ix.programAddress)).toEqual([
      "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih",
      "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih",
    ]);
    // What goes back to Phoenix is exactly the transaction Ana's wallet signed.
    expect(t.sent[0]).toBe("AQ==");
    expect(outcome).toMatchObject({ ok: true, onboarded: true, collateralBefore: 0n });
  });

  it("tells the wait screen exactly when the wallet is asked: twice for a new wallet, each cleared once signed", async () => {
    const asked: boolean[] = [];
    const t = deps({ states: [fresh, filled], approving: (now) => asked.push(now) });
    await placePhoenixTrade(anaUp, t.deps);
    expect(asked).toEqual([true, false, true, false]);
  });

  it("only enables a wallet that is registered but cannot deposit yet", async () => {
    const registered = {
      ...withoutPositions,
      snapshot: {
        ...withoutPositions.snapshot,
        capabilities: { ...withoutPositions.snapshot.capabilities, flags: 6 },
      },
    };
    const enableOnly = {
      ...register.response,
      includeRegisterTrader: false,
      instructions: [register.response.instructions[1]],
    };
    const t = deps({ states: [registered, filled], registerAnswer: async () => enableOnly });
    const outcome = await placePhoenixTrade(anaUp, t.deps);
    expect(t.signed[0]).toHaveLength(1);
    expect(outcome).toMatchObject({ ok: true, onboarded: true });
  });

  it("leaves the USDC in the wallet and says so when the order is refused", async () => {
    const t = deps({
      states: [withoutPositions],
      send: async () => {
        throw new Error("Transaction simulation failed: custom program error 0x9103");
      },
    });
    expect(await placePhoenixTrade(anaUp, t.deps)).toEqual({
      ok: false,
      maybe: false,
      message:
        "Your Loan is open and the $30 is in your wallet. The trade was not made on Phoenix. Try again, or repay the Loan to take your Card back.",
    });
  });

  it("never offers the order again when sending ends without knowing whether it landed", async () => {
    const t = deps({
      states: [withoutPositions],
      send: async () => {
        throw new ConfirmationUnknown("the network did not answer");
      },
    });
    expect(await placePhoenixTrade(anaUp, t.deps)).toEqual({
      ok: false,
      maybe: true,
      collateralBefore: 77_406_507n,
      message:
        "Your Loan is open. We could not confirm the trade on Phoenix: it may have gone through. Check your position on the Card.",
    });
  });

  it("never says the trade was not made when the order confirmed but Phoenix could not be read back", async () => {
    let reads = 0;
    const t = deps({
      states: [],
      traderState: async () => {
        reads += 1;
        if (reads === 1) return withoutPositions;
        throw new Error("Phoenix answered 503");
      },
    });
    expect(await placePhoenixTrade(anaUp, t.deps)).toMatchObject({
      ok: false,
      maybe: true,
      signature: "open-signature",
    });
  });

  it("says it cannot confirm the fill when the order went out but Phoenix shows no position", async () => {
    const t = deps({ states: [withoutPositions, withoutPositions] });
    expect(await placePhoenixTrade(anaUp, t.deps)).toEqual({
      ok: false,
      maybe: true,
      signature: "open-signature",
      collateralBefore: 77_406_507n,
      message:
        "Your Loan is open. We could not confirm the trade on Phoenix: it may have gone through. Check your position on the Card.",
    });
  });

  it("does not open when Phoenix's onboarding answer is not Ana's own account", async () => {
    const tampered = structuredClone(register.response);
    const keys = tampered.instructions[0]?.keys ?? [];
    keys[5] = { pubkey: "4uLsgEYHvm6pgxUbCoL1zS75E8KVLtHtDx68UWRWJvX6", isSigner: false, isWritable: true };
    const t = deps({ states: [fresh], registerAnswer: async () => tampered });
    const outcome = await placePhoenixTrade(anaUp, t.deps);
    expect(t.signed).toHaveLength(0);
    expect(outcome).toMatchObject({ ok: false, maybe: false });
  });

  it("refuses the open when the account holds a position in the market by the time the Loan has paid out", async () => {
    const t = deps({ states: [trading] });
    const outcome = await placePhoenixTrade(anaUp, t.deps);
    expect(t.signed).toHaveLength(0);
    expect(outcome).toEqual({
      ok: false,
      maybe: false,
      message:
        "Your Loan is open and the $30 is in your wallet. You already have a SOL position on Phoenix. Choose another market, or close that position first.",
    });
  });
});
