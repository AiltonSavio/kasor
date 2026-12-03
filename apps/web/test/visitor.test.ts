import { describe, expect, it } from "vitest";
import { VISITOR_HEADER, visitorAddress } from "../src/server/visitor";

const from = (headers: Record<string, string>, host?: string) =>
  visitorAddress(new Request("https://kasor.test/", { headers }), { KASOR_HOST: host });

describe("the visitor's address", () => {
  it("in the Worker and on the server behind it, is the one our Worker took from Cloudflare", () => {
    for (const host of ["cloudflare", "origin"]) {
      expect(
        from(
          { [VISITOR_HEADER]: "203.0.113.7", "x-forwarded-for": "10.0.0.1", "x-real-ip": "10.0.0.2" },
          host,
        ),
      ).toBe("203.0.113.7");
    }
  });

  it("there, is never one the visitor wrote: with no word from the Worker it is unknown", () => {
    expect(
      from(
        { "x-forwarded-for": "6.6.6.1", "x-real-ip": "6.6.6.2", "cf-connecting-ip": "6.6.6.3" },
        "cloudflare",
      ),
    ).toBe("unknown");
  });

  it("on a laptop is what the local proxy says, and the Worker's header counts for nothing", () => {
    expect(
      from({ "x-real-ip": "100.64.0.9", "x-forwarded-for": "6.6.6.1", [VISITOR_HEADER]: "6.6.6.2" }),
    ).toBe("100.64.0.9");
    expect(from({ "x-forwarded-for": "100.64.0.9, 127.0.0.1" })).toBe("100.64.0.9");
    expect(from({ [VISITOR_HEADER]: "6.6.6.2", "cf-connecting-ip": "6.6.6.3" })).toBe("unknown");
  });
});
