import type { Network } from "./config";
import {
  betPath,
  CARDS,
  CHECK_WALLET,
  cardPath,
  HOME,
  marketPath,
  PREDICTIONS,
  packPath,
  splitPackPath,
  splitPath,
} from "./routes";

/**
 * The real screen a `/dev` fixture screen shows, so the navigation marks that screen's tab on it and the approved
 * screenshots look as the app does. Undefined for a fixture that is no screen of the app (a gallery, a full-screen flow).
 */
export function fixtureStandsFor(path: string): string | undefined {
  const [, dev, group, name = ""] = path.split("/");
  if (dev !== "dev") return undefined;
  if (group === "wallet-preview") return CHECK_WALLET;
  if (group === "guide" || group === "rip3d") return undefined;
  if (group === "predict") return betPath({ card: "fixture", loanNumber: 1n });
  // the other groups show a Card's screen in one of its states
  if (group !== "screens") return cardPath("fixture");
  if (name.startsWith("pack-page") || name.startsWith("token-pay")) return packPath("fixture");
  if (name === "packs-share" || name.startsWith("home")) return HOME;
  if (name === "split-choose") return splitPackPath("fixture");
  if (name.startsWith("split-")) return splitPath("fixture");
  if (name.startsWith("direct-bets")) return PREDICTIONS;
  if (name.startsWith("market")) return marketPath("fixture");
  if (name.startsWith("yours")) return CARDS;
  if (name === "pouches" || name === "rarity" || name === "skeletons" || name === "sweep") return undefined;
  return cardPath("fixture");
}

/** The network a `/dev` fixture screen shows its screen as on, when it is not the build's: the footer is drawn for it. */
export function fixtureNetwork(path: string): Network | undefined {
  return /^\/dev\/screens\/[^/]*-mainnet$/.test(path) ? "mainnet" : undefined;
}
