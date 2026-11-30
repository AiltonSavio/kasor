// QA S6: a refused Rip reloads the pack list, the refused machine drops out of it, and the pack's page used to fall back to
// "This pack is not available right now". The Player must read why, and be offered the next pack.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PackDetailScreen } from "../src/components/PackDetailScreen";
import { candidates, parseMachines } from "../src/lib/packs";
import machines from "./fixtures/pack-core-machines-devnet.json";

const next = candidates(parseMachines(machines))[0];
if (!next) throw new Error("fixture");
const rip = { label: "Rip", disabled: false, onRip: () => {} };

describe("a pack's page after its Rip was refused and the pack left the list", () => {
  it("shows the refusal sentence and the offer of the next pack", () => {
    const html = renderToStaticMarkup(
      <PackDetailScreen
        pack={undefined}
        loading={false}
        rip={rip}
        refusal="This pack is sold out right now. Nothing was charged."
        offer={{ pack: next, onTake: vi.fn() }}
      />,
    );
    expect(html).toContain("This pack is sold out right now. Nothing was charged.");
    expect(html).toContain(`See the `);
    expect(html).toContain(next.name);
    expect(html).not.toContain("This pack is not available right now");
  });

  it("still says the pack is not available when nothing explains it", () => {
    const html = renderToStaticMarkup(<PackDetailScreen pack={undefined} loading={false} rip={rip} />);
    expect(html).toContain("This pack is not available right now");
  });

  it("an old link to a removed pack with a failed balance read still says it is not available", () => {
    const html = renderToStaticMarkup(
      <PackDetailScreen
        pack={undefined}
        loading={false}
        rip={rip}
        error="Could not read your USDC balance. Try again in a moment."
      />,
    );
    expect(html).toContain("This pack is not available right now");
    expect(html).not.toContain("Could not read your USDC balance");
  });
});
