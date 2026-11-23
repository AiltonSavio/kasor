import { describe, expect, it } from "vitest";
import { timeAgo } from "../src/lib/timeAgo";

describe("timeAgo", () => {
  const now = new Date("2026-11-23T12:00:00Z");
  it("counts back in minutes, hours and days", () => {
    expect(timeAgo("2026-11-23T11:59:30Z", now)).toBe("just now");
    expect(timeAgo("2026-11-23T11:55:00Z", now)).toBe("5m ago");
    expect(timeAgo("2026-11-23T09:00:00Z", now)).toBe("3h ago");
    expect(timeAgo("2026-11-21T12:00:00Z", now)).toBe("2d ago");
  });
  it("is empty without a usable time", () => {
    expect(timeAgo(undefined, now)).toBe("");
    expect(timeAgo("soon", now)).toBe("");
  });
});
