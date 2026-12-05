import { describe, expect, it } from "vitest";
import { busiestHour, probesIn } from "../scripts/count-pack-probes.mjs";

const event = (url: string, ...lines: string[]) =>
  JSON.stringify(
    {
      eventTimestamp: 1,
      event: { request: { url } },
      logs: lines.map((message) => ({ level: "info", message: [message] })),
    },
    null,
    2,
  );
const probe = (at: string, code: string) => `[pack probe] ${JSON.stringify({ at, code, outcome: "rips" })}`;

describe("counting the Worker's generatePack probes from a tail", () => {
  it("reads every probe line of the tail's events, written one after another", () => {
    const capture = [
      event("https://devnet.kasor.app/api/packs", probe("2026-12-05T18:40:11.664Z", "pokemon_1000"), "other"),
      event("https://devnet.kasor.app/"),
      event("https://devnet.kasor.app/api/packs", probe("2026-12-05T18:41:17.310Z", "pokemon_250")),
    ].join("\n");
    expect(probesIn(capture)).toEqual([
      { at: "2026-12-05T18:40:11.664Z", code: "pokemon_1000", outcome: "rips" },
      { at: "2026-12-05T18:41:17.310Z", code: "pokemon_250", outcome: "rips" },
    ]);
  });

  it("keeps the events before a tail cut off mid-event", () => {
    const capture = `${event("https://devnet.kasor.app/api/packs", probe("2026-12-05T18:40:11.664Z", "a"))}\n{ "eventTi`;
    expect(probesIn(capture)).toHaveLength(1);
  });

  it("finds the most probes sent in any one hour", () => {
    const at = (minute: number) => ({
      at: new Date(Date.UTC(2026, 11, 5, 18, minute)).toISOString(),
      code: "x",
    });
    expect(busiestHour([])).toBe(0);
    expect(busiestHour([at(0), at(10), at(20), at(70), at(75)])).toBe(3);
    expect(busiestHour([at(0), at(61), at(62), at(63), at(119)])).toBe(4);
  });
});
