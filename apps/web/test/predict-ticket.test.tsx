import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TradeTicket } from "../src/components/TradeTicket";
import { SPEC_LIMITS } from "../src/lib/borrow";
import type { Reveal } from "../src/lib/flow";
import { devChoices } from "../src/lib/predict/devData";
import { withData } from "./helpers/dataRoot";

const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
const reveal: Reveal = {
  packType: "onepiece_50",
  buyback: 51_000_000n,
  buybackEndsAt: new Date(Date.now() + 3 * 86_400_000),
  card: {
    address: "So11111111111111111111111111111111111111112",
    name: "Otter",
    imageUrl: "/x.webp",
    insuredValue: 60,
    rarity: "Common",
  },
};
const now = BigInt(Math.floor(Date.now() / 1000));
const ticket = (outcomeKey?: string) =>
  renderToStaticMarkup(
    withData(
      <TradeTicket
        reveal={reveal}
        limits={SPEC_LIMITS}
        busy={false}
        error={undefined}
        onBorrow={() => {}}
        onBack={() => {}}
        preview={{
          tab: "predictions",
          now,
          feed: "ready",
          choices: devChoices(now),
          eventId: "g1",
          ...(outcomeKey ? { outcomeKey } : {}),
        }}
      />,
    ),
  );
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("the prediction ticket asks a question and answers with keys (round 19, B)", () => {
  it("asks the market as a question in the serif, with the series and its close under it", () => {
    const html = ticket();
    expect(html).toMatch(/<h2 class="predict-question">Who wins, Harbor Gulls or Ridge Wolves\?<\/h2>/);
    expect(text(html)).toContain("Game · Closes in");
  });

  it("the answers are buttons, stacked keys, unmistakably not read-only tiles", () => {
    const html = ticket();
    expect(
      html.match(/<button type="button" aria-pressed="false"[^>]*class="outcome-btn answer-key"/g),
    ).toHaveLength(2);
    expect(html).not.toContain('class="stat-tile');
    expect(css).toMatch(/\.answer-keys \{\s*display: grid;/);
    expect(css).toMatch(/\.outcome-btn\.answer-key \{[^}]*border-radius: var\(--radius-button\);/);
  });

  it("before a pick the receipt asks for one and Place bet waits", () => {
    const words = text(ticket());
    expect(words).toContain("Pick Harbor Gulls or Ridge Wolves");
    expect(ticket()).toMatch(/<button type="button" class="btn primary place-bet sweep" disabled="">/);
  });

  it("before a pick there is no amount: no field, chips, slider, 'You bet', nor an amount on the button (phone test defect 8)", () => {
    const html = ticket();
    expect(html).not.toContain('class="amount-row');
    expect(html).not.toContain("amount-slider");
    expect(text(html)).not.toMatch(/You bet/);
    expect(text(html)).toMatch(/Place bet\s*$|Place bet (?!·)/);
    expect(text(html)).not.toMatch(/Place bet · \$/);
  });

  it("a pick fills its key with a check and the receipt says what it pays; one brass Place bet with the amount", () => {
    const html = ticket("g1-a:yes");
    expect(html).toMatch(/aria-pressed="true"[^>]*class="outcome-btn answer-key on"/);
    expect(html).toContain("answer-check");
    expect(text(html)).not.toMatch(/You bet|At least/);
    expect(text(html)).toMatch(/Pays \$[\d.,]+ on Harbor Gulls/);
    expect(text(html)).toMatch(/Place bet · \$\d/);
    expect(html).toContain('class="amount-row');
    expect(html.match(/btn primary/g)).toHaveLength(1);
  });
});
