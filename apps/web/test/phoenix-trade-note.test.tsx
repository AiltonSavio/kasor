import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PhoenixTradeNote } from "../src/components/PhoenixTradeNote";

const text = (html: string) => html.replace(/<[^>]+>/g, "").replaceAll("&#x27;", "'");

describe("PhoenixTradeNote", () => {
  it("leads a first Phoenix trade with its title, in bold", () => {
    const html = renderToStaticMarkup(<PhoenixTradeNote status="missing" solPrice={71_010_000n} />);
    expect(html).toContain("<strong>First trade on Phoenix.</strong>");
    expect(text(html)).toBe(
      "First trade on Phoenix. Your trade runs on Phoenix. The first time, Phoenix needs a trading account for your wallet: a one-time 0.0084 SOL (about $0.59). It stays in that account, and Phoenix has no way to give it back today. You won't pay it again.",
    );
  });

  it("only names Phoenix for a wallet that already trades there", () => {
    expect(text(renderToStaticMarkup(<PhoenixTradeNote status="activated" />))).toBe(
      "Your trade runs on Phoenix.",
    );
  });
});
