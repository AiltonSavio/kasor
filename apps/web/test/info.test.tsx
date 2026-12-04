import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DeadlineInfo } from "../src/components/DeadlineInfo";
import { Info } from "../src/components/Info";
import { Tile } from "../src/components/Tile";

describe("the info button", () => {
  it("is a named disclosure button, closed, with its text in the page but hidden", () => {
    const html = renderToStaticMarkup(<Info label="the Deadline">The sentence.</Info>);
    expect(html).toContain('aria-label="More about the Deadline"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toMatch(/aria-controls="([^"]+)"/);
    const id = /aria-controls="([^"]+)"/.exec(html)?.[1];
    expect(html).toContain(`id="${id}"`);
    expect(html).toMatch(/<span[^>]*hidden[^>]*>The sentence\.<\/span>/);
  });

  it("can take the id a field points aria-describedby at", () => {
    expect(
      renderToStaticMarkup(
        <Info label="x" id="note">
          Text
        </Info>,
      ),
    ).toContain('id="note"');
  });

  it("sits beside a tile's label", () => {
    const html = renderToStaticMarkup(
      <Tile label="Repay by" value="Wed" info={<Info label="the Deadline">Why</Info>} />,
    );
    expect(html).toMatch(/stat-label">Repay by<span class="info"/);
  });
});

describe("what happens at the Deadline", () => {
  it("says in one short sentence that the Card is sold back and the rest is paid to the Player", () => {
    const html = renderToStaticMarkup(
      <DeadlineInfo floor={238_000_000n} owed={180_280_000n} oursOn="Fri 1 Jan" overdue={false} />,
    );
    expect(html).toContain(
      "At the Deadline the Card is sold back for $238, and you get what is left after the $180.28 you owe.",
    );
  });

  it("adds that the sandbox's Deadline is short, and nothing more", () => {
    const html = renderToStaticMarkup(
      <DeadlineInfo floor={238_000_000n} owed={180_280_000n} oursOn="Fri 1 Jan" overdue={false} />,
    );
    const text = html.replace(/<[^>]+>/g, " ").replaceAll("&#x27;", "'");
    expect(text).toContain("The sandbox's Deadline is short, so you can watch it happen.");
    expect(text).not.toContain("mainnet");
    expect(text).not.toContain("becomes ours");
  });
});

describe("what happens at the Deadline, on mainnet", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("says, instead of the sandbox line, when the Card becomes ours", async () => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_NETWORK", "mainnet");
    vi.stubEnv("RPC_UPSTREAM_URL", "https://rpc.example");
    const { DeadlineInfo: Mainnet } = await import("../src/components/DeadlineInfo");
    const text = renderToStaticMarkup(
      <Mainnet floor={238_000_000n} owed={180_280_000n} oursOn="Fri 1 Jan" overdue={false} />,
    ).replace(/<[^>]+>/g, " ");
    expect(text).toContain("If it is not sold and you have not repaid, the Card becomes ours on Fri 1 Jan.");
    expect(text).not.toContain("sandbox");
  });
});
