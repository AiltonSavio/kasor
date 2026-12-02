import { betPath, CARDS, cardPath, HOME, PREDICTIONS, packPath, splitPackPath, splitPath } from "./routes";

/**
 * The real screen a `/dev` fixture screen shows, so the navigation marks that screen's tab on it and the approved
 * screenshots look as the app does. Undefined for a fixture that is no screen of the app (a gallery, a full-screen flow).
 */
export function fixtureStandsFor(path: string): string | undefined {
  const [, dev, group, name = ""] = path.split("/");
  if (dev !== "dev") return undefined;
  if (group === "guide" || group === "rip3d") return undefined;
  if (group === "predict") return betPath({ card: "fixture", loanNumber: 1n });
  // the other groups show a Card's screen in one of its states
  if (group !== "screens") return cardPath("fixture");
  if (name.startsWith("pack-page")) return packPath("fixture");
  if (name === "split-choose") return splitPackPath("fixture");
  if (name.startsWith("split-")) return splitPath("fixture");
  if (name === "packs-share") return HOME;
  if (name.startsWith("direct-bets")) return PREDICTIONS;
  if (name.startsWith("yours")) return CARDS;
  if (name === "pouches" || name === "rarity" || name === "skeletons") return undefined;
  return cardPath("fixture");
}
