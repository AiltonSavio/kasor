// Ticket 68: what the mainnet ticket says about the trade. The first-trade line is Ailton's approved copy (2026-11-30).
import { describe, expect, it } from "vitest";
import { phoenixTicketNote } from "../src/lib/phoenixWords";

describe("phoenixTicketNote", () => {
  it("tells a wallet new to Phoenix about the one-time account, with its dollar value at SOL's price", () => {
    expect(phoenixTicketNote({ status: "missing", solPrice: 71_010_000n })).toEqual({
      title: "First trade on Phoenix.",
      text: "Your trade runs on Phoenix. The first time, Phoenix needs a trading account for your wallet: a one-time 0.0084 SOL (about $0.59). It stays in that account, and Phoenix has no way to give it back today. You won't pay it again.",
    });
  });

  it("leaves the dollar value out when SOL's price is not known", () => {
    expect(phoenixTicketNote({ status: "missing" }).text).toContain("a one-time 0.0084 SOL. It stays");
  });

  it("only names Phoenix for a wallet that already has its account", () => {
    expect(phoenixTicketNote({ status: "activated", solPrice: 71_010_000n })).toEqual({
      text: "Your trade runs on Phoenix.",
    });
    expect(phoenixTicketNote({ status: "registered" })).toEqual({ text: "Your trade runs on Phoenix." });
    expect(phoenixTicketNote({})).toEqual({ text: "Your trade runs on Phoenix." });
  });
});
