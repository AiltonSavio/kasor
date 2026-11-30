import { flight, getEmberDepositDecoder, getPlaceMarketOrderDecoder, Side } from "@ellipsis-labs/rise";
import { AccountRole, address } from "@solana/kit";
import { describe, expect, it } from "vitest";
import {
  parsePhoenixExchange,
  parsePhoenixMarkPrice,
  phoenixAccountStatus,
  phoenixOnboardingInstructions,
  phoenixPosition,
  phoenixRegisterRequest,
  phoenixSendRegisterRequest,
} from "../src/lib/phoenix";
import { phoenixOpenInstructions } from "../src/lib/phoenixOpen";
import register from "./fixtures/phoenix-build-register-ixs.json";
import exchangeAnswer from "./fixtures/phoenix-exchange.json";
import mark from "./fixtures/phoenix-mark-sol.json";
import fresh from "./fixtures/phoenix-trader-state-fresh.json";
import trading from "./fixtures/phoenix-trader-state-sol-short.json";

describe("phoenixAccountStatus", () => {
  it("a wallet Phoenix has never seen needs onboarding and its rent", () => {
    expect(phoenixAccountStatus(fresh)).toBe("missing");
  });

  it("a wallet already trading on Phoenix skips onboarding", () => {
    expect(phoenixAccountStatus(trading)).toBe("activated");
  });

  it("a registered wallet without the deposit capability only needs Phoenix's enabling step", () => {
    // After register_trader alone the spike's LiteSVM run logged the trader's flags as
    // 0x6 (CAN_PLACE_LIMIT | CAN_PLACE_MARKET): no deposit capability (0x10).
    const registered = {
      ...trading,
      snapshot: { ...trading.snapshot, capabilities: { ...trading.snapshot.capabilities, flags: 6 } },
    };
    expect(phoenixAccountStatus(registered)).toBe("registered");
  });

  it("refuses an answer that is not a trader state", () => {
    expect(() => phoenixAccountStatus({ error: "rate limited" })).toThrow("Phoenix returned no trader state");
  });
});

describe("Phoenix onboarding, paid by the Player", () => {
  const player = address(register.request.traderAuthority);
  const phoenixOnboarder = address("EzkM8YbCkBLaCqX2cdxtMyxfTLpKui3mWQWnhe5w2P4Z");

  it("asks Phoenix for the Player's own account, with the Player paying", () => {
    expect(phoenixRegisterRequest(player)).toEqual({
      traderAuthority: player,
      txFeePayer: player,
      maxPositions: 32,
    });
  });

  it("turns Phoenix's answer into the two instructions: the Player pays and signs, Phoenix's onboarder only co-signs", async () => {
    const instructions = await phoenixOnboardingInstructions(register.response, player);
    expect(instructions).toHaveLength(2);
    const signers = instructions.flatMap((ix) =>
      (ix.accounts ?? []).filter(
        (a) => a.role === AccountRole.WRITABLE_SIGNER || a.role === AccountRole.READONLY_SIGNER,
      ),
    );
    expect(signers).toEqual([
      { address: player, role: AccountRole.WRITABLE_SIGNER },
      { address: phoenixOnboarder, role: AccountRole.READONLY_SIGNER },
    ]);
  });

  // Each tampered answer below still names the Player as fee payer, so only the instructions themselves can give it away.
  const refused = "Phoenix's onboarding answer is not the Player's own account";
  const ben = address("6sjmtuRcmtmAHRAs8gjVsctjZLK6juLHX83kDVFJcAuM");
  const bensAccount = address("4uLsgEYHvm6pgxUbCoL1zS75E8KVLtHtDx68UWRWJvX6");

  it("refuses Ana's answer handed to Ben", async () => {
    await expect(phoenixOnboardingInstructions(register.response, ben)).rejects.toThrow(refused);
  });

  it("refuses an answer that registers Ben's wallet at the Player's expense", async () => {
    const tampered = structuredClone(register.response);
    const keys = tampered.instructions[0]?.keys ?? [];
    keys[4] = { pubkey: ben, isSigner: false, isWritable: false };
    await expect(phoenixOnboardingInstructions(tampered, player)).rejects.toThrow(refused);
  });

  it("refuses an answer that creates an account other than the Player's main one", async () => {
    const tampered = structuredClone(register.response);
    const keys = tampered.instructions[0]?.keys ?? [];
    keys[5] = { pubkey: bensAccount, isSigner: false, isWritable: true };
    await expect(phoenixOnboardingInstructions(tampered, player)).rejects.toThrow(refused);
  });

  it("refuses an answer for a bigger account than the 32 positions the Player was quoted", async () => {
    const tampered = structuredClone(register.response);
    const data = tampered.instructions[0]?.data ?? [];
    data[8] = 128;
    await expect(phoenixOnboardingInstructions(tampered, player)).rejects.toThrow(refused);
  });

  it("refuses an answer for a second portfolio, which Kasor's trades would never use", async () => {
    const tampered = structuredClone(register.response);
    const data = tampered.instructions[0]?.data ?? [];
    data[16] = 1;
    await expect(phoenixOnboardingInstructions(tampered, player)).rejects.toThrow(refused);
  });

  it("refuses an answer with an extra instruction", async () => {
    const tampered = structuredClone(register.response);
    const transfer = {
      programId: "11111111111111111111111111111111",
      keys: [
        { pubkey: player, isSigner: true, isWritable: true },
        { pubkey: ben, isSigner: false, isWritable: true },
      ],
      data: [2, 0, 0, 0, 0, 202, 154, 59, 0, 0, 0, 0],
    };
    tampered.instructions.push(transfer);
    await expect(phoenixOnboardingInstructions(tampered, player)).rejects.toThrow(refused);
  });

  it("refuses an answer in which Phoenix's onboarder would pay", async () => {
    const tampered = structuredClone(register.response);
    const onboarderKey = tampered.instructions[1]?.keys.find((k) => k.isSigner);
    if (onboarderKey) onboarderKey.isWritable = true;
    await expect(phoenixOnboardingInstructions(tampered, player)).rejects.toThrow(refused);
  });

  it("refuses an answer with no instructions", async () => {
    await expect(phoenixOnboardingInstructions({ error: "bad request" }, player)).rejects.toThrow(
      "Phoenix returned no onboarding instructions",
    );
  });

  it("sends the Player-signed transaction back for Phoenix to co-sign and submit", () => {
    expect(phoenixSendRegisterRequest("AQID", player)).toEqual({
      transaction: "AQID",
      traderAuthority: player,
      txFeePayer: player,
      maxPositions: 32,
      traderPdaIndex: 0,
      traderSubaccountIndex: 0,
    });
  });
});

describe("phoenixOpenInstructions: the Player's deposit and order in one transaction", () => {
  const exchange = parsePhoenixExchange(exchangeAnswer);
  const ana = address("9JiF5DRCnwZRXQ5db3SYwwo4Aw6SMxRvWvWmqJ8wu32D");
  const builderAuthority = address("FQJZuGgzKtUxRsKJns9KcPy4nGvkAJwL6XF5P6TDhgTc");
  const builderTrader = address("K81hwLWoNv9vJNTeDFWeexwnhgMiQhQaohWeN6Xk4KT");
  // Ana draws $30 and picks SOL Up at 3x with SOL at $71.01: $90 of size.
  const anaUp = {
    wallet: ana,
    market: "SOL" as const,
    side: "long" as const,
    leverage: 3,
    principal: 30_000_000n,
    price: 71_010_000n,
  };
  const order = (instructions: Awaited<ReturnType<typeof phoenixOpenInstructions>>) => {
    const proxy = instructions.at(-1);
    if (!proxy) throw new Error("no order");
    return { proxy, packet: getPlaceMarketOrderDecoder().decode(proxy.data?.slice(8) ?? new Uint8Array()) };
  };

  it("deposits exactly what Ana drew, through Ember", async () => {
    const instructions = await phoenixOpenInstructions(exchange, anaUp);
    const ember = instructions.find(
      (ix) => ix.programAddress === "EMBERpYNE6ehWmXymZZS2skiFmCa9V5dp14e1iduM5qy",
    );
    expect(getEmberDepositDecoder().decode(ember?.data ?? new Uint8Array())).toBe(30_000_000n);
  });

  it("routes the order through Flight with our builder, so the builder fee is paid in the fill", async () => {
    const { proxy } = order(await phoenixOpenInstructions(exchange, anaUp));
    expect(proxy.programAddress).toBe(flight.FLIGHT_PROGRAM_ADDRESS);
    expect(proxy.accounts?.[2]?.address).toBe(builderAuthority);
    expect(proxy.accounts?.[3]?.address).toBe(builderTrader);
  });

  it("buys $90 of SOL as 126 whole lots of 0.01 SOL, all or nothing, at most 2% above the price", async () => {
    const { packet } = order(await phoenixOpenInstructions(exchange, anaUp));
    expect(packet.side).toBe(Side.Bid);
    expect(packet.numBaseLots).toBe(126n);
    expect(packet.minBaseLotsToFill).toBe(126n);
    // A SOL tick is $0.01 (a recorded fill: entryPriceTicks 7207 at $72.07); $71.01 + 2% = $72.43.
    expect(packet.priceInTicks).toBe(7243n);
  });

  it("sells for Down, at most 2% below the price", async () => {
    const { packet } = order(await phoenixOpenInstructions(exchange, { ...anaUp, side: "short" }));
    expect(packet.side).toBe(Side.Ask);
    // $71.01 - 2% = $69.5898, rounded up to the tick so the limit is never looser than 2%.
    expect(packet.priceInTicks).toBe(6959n);
  });

  it("sizes ETH in lots of 0.001 ETH with a $0.10 tick", async () => {
    // $90 at $1,637.30 is 0.05497 ETH: 54 lots. A recorded ETH order book steps by $0.10; $1,637.30 + 2% = $1,670.04.
    const { packet } = order(
      await phoenixOpenInstructions(exchange, { ...anaUp, market: "ETH", price: 1_637_300_000n }),
    );
    expect(packet.numBaseLots).toBe(54n);
    expect(packet.priceInTicks).toBe(16700n);
  });

  it("sizes BTC in lots of 0.0001 BTC with a $1 tick", async () => {
    // $90 at $58,671 is 0.001534 BTC: 15 lots. A recorded BTC fill sits at 59226 ticks for $59,226; $58,671 + 2% = $59,844.42.
    const { packet } = order(
      await phoenixOpenInstructions(exchange, { ...anaUp, market: "BTC", price: 58_671_000_000n }),
    );
    expect(packet.numBaseLots).toBe(15n);
    expect(packet.priceInTicks).toBe(59844n);
  });

  it("refuses a trade smaller than Phoenix's smallest order", async () => {
    await expect(
      phoenixOpenInstructions(exchange, { ...anaUp, principal: 200_000n, leverage: 3 }),
    ).rejects.toThrow("Phoenix's smallest SOL order is 0.01 SOL");
  });
});

describe("phoenixPosition: the Loan's market in the Player's Phoenix account", () => {
  it("reads a short: side, size in lots and dollars, entry and Phoenix's liquidation price", () => {
    expect(phoenixPosition(trading, "SOL")).toEqual({
      side: "short",
      lots: 4n,
      size: 2_882_800n,
      entry: 72_070_000n,
      liquidation: 1_730_110_000n,
    });
  });

  it("reads a long that Phoenix cannot liquidate on its own (cross margin covers it)", () => {
    expect(phoenixPosition(trading, "BTC")).toEqual({
      side: "long",
      lots: 1n,
      size: 5_922_600n,
      entry: 59_226_000_000n,
      liquidation: undefined,
    });
  });

  it("rounds a liquidation price finer than a micro-dollar toward the danger", () => {
    const at = (side: "long" | "short") => {
      const answer = structuredClone(trading);
      const sub = answer.snapshot.subaccounts[0];
      if (!sub) throw new Error("fixture has no main account");
      const sol = sub.positions.find((p) => p.symbol === "SOL");
      if (sol) sol.basePositionLots = side === "long" ? "4" : "-4";
      const liq = sub.margin.positions.SOL?.liquidationPrice;
      if (liq) Object.assign(liq, { value: 123_456_789, decimals: 8, ui: "1.23456789" });
      return phoenixPosition(answer, "SOL")?.liquidation;
    };
    expect(at("long")).toBe(1_234_568n);
    expect(at("short")).toBe(1_234_567n);
  });

  it("has no position in a market the account does not trade", () => {
    expect(phoenixPosition(trading, "ETH")).toBeUndefined();
    expect(phoenixPosition(fresh, "SOL")).toBeUndefined();
  });

  it("refuses an answer that is not a trader state", () => {
    expect(() => phoenixPosition({ error: "rate limited" }, "SOL")).toThrow(
      "Phoenix returned no trader state",
    );
  });
});

describe("parsePhoenixMarkPrice", () => {
  it("reads Phoenix's SOL mark price in USD micro-units", () => {
    expect(parsePhoenixMarkPrice(mark)).toBe(71_010_000n);
  });

  it("refuses an answer with no price", () => {
    expect(() => parsePhoenixMarkPrice({ markPrice: {} })).toThrow("Phoenix returned no mark price");
  });
});
