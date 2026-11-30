import { flight, getEmberDepositDecoder, getPlaceMarketOrderDecoder, Side } from "@ellipsis-labs/rise";
import { AccountRole, address } from "@solana/kit";
import { describe, expect, it } from "vitest";
import {
  parsePhoenixExchange,
  phoenixAccountStatus,
  phoenixOnboardingInstructions,
  phoenixOpenInstructions,
  phoenixPosition,
  phoenixRegisterRequest,
  phoenixSendRegisterRequest,
} from "../src/lib/phoenix";
import register from "./fixtures/phoenix-build-register-ixs.json";
import exchangeAnswer from "./fixtures/phoenix-exchange.json";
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

  it("turns Phoenix's answer into the two instructions: the Player pays and signs, Phoenix's onboarder only co-signs", () => {
    const instructions = phoenixOnboardingInstructions(register.response, player);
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
    expect(Array.from(instructions[0]?.data ?? []).slice(0, 8)).toEqual(
      register.response.instructions[0]?.data.slice(0, 8),
    );
  });

  it("refuses an answer made for another wallet", () => {
    const other = address("6sjmtuRcmtmAHRAs8gjVsctjZLK6juLHX83kDVFJcAuM");
    expect(() => phoenixOnboardingInstructions(register.response, other)).toThrow(
      "Phoenix's onboarding answer is for another wallet",
    );
  });

  it("refuses an answer in which a second signer would pay", () => {
    const tampered = structuredClone(register.response);
    const onboarderKey = tampered.instructions[1]?.keys.find((k) => k.isSigner);
    if (onboarderKey) onboarderKey.isWritable = true;
    expect(() => phoenixOnboardingInstructions(tampered, player)).toThrow(
      "Phoenix's onboarding would charge a wallet other than the Player's",
    );
  });

  it("refuses an answer with no instructions", () => {
    expect(() => phoenixOnboardingInstructions({ error: "bad request" }, player)).toThrow(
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
