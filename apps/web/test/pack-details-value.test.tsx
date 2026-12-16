import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PackDetails } from "../src/components/PackDetails";
import { WhatsInside } from "../src/components/WhatsInside";
import { listableOwnMachines } from "../src/lib/packs";
import { ownMachineAnswer } from "./helpers/ownMachines";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("a Pack's details, from the machine that sells it", () => {
  it("states our $25 Pack's own average value and odds", () => {
    const [pack] = listableOwnMachines(
      {
        machines: [
          ownMachineAnswer("yu07w_vortex_25", 25, {
            ev: 24.5,
            odds: { common: 0.7, uncommon: 0.25, rare: 0.04, epic: 0.01 },
          }),
        ],
      },
      () => undefined,
    );
    if (!pack) throw new Error("the machine was not listed");
    for (const shown of [
      text(renderToStaticMarkup(<PackDetails pack={pack} />)),
      text(renderToStaticMarkup(<WhatsInside pack={pack} detail />)),
    ]) {
      expect(shown).toContain("worth $24.50 on average");
      expect(shown).toMatch(/70% .* 25% .* 4% .* 1%/);
    }
  });

  it("says no average when the vault states none, not even the value the machine aims for", () => {
    const [pack] = listableOwnMachines(
      { machines: [ownMachineAnswer("yu07w_vortex_25", 25, { ev: null, targetEv: 24.5 })] },
      () => undefined,
    );
    if (!pack) throw new Error("the machine was not listed");
    expect(text(renderToStaticMarkup(<PackDetails pack={pack} />))).not.toContain("on average");
  });
});
