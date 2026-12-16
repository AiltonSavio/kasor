import type { Network } from "./config";
import {
  betPath,
  CARDS,
  CHECK_WALLET,
  CHECKOUT,
  CREATOR_PAGES,
  cardPath,
  DEVELOPERS_CHECKOUT,
  HOME,
  marketPath,
  POSITIONS,
  PREDICTIONS,
  packOrPumpPath,
  packPath,
  splitPackPath,
  splitPath,
} from "./routes";

const TOKEN_PAGE = `${HOME}?token=fixture`;

export function fixtureStandsFor(path: string): string | undefined {
  const [, dev, group, name = ""] = path.split("/");
  if (dev !== "dev") return undefined;
  if (group === "wallet-preview") return CHECK_WALLET;
  if (group === "checkout") return CHECKOUT;
  if (group === "developers") return DEVELOPERS_CHECKOUT;
  if (group === "creator-entry") return "/token-pack/preview";
  if (group === "token-page") return TOKEN_PAGE;
  if (group === "guide" || group === "rip3d" || group === "token-seal") return undefined;
  if (group === "predict") return betPath({ card: "fixture", loanNumber: 1n });
  if (group !== "screens") return cardPath("fixture");
  if (name.startsWith("your-pages")) return CREATOR_PAGES;
  if (name.startsWith("creator-") || name.startsWith("studio-")) return "/token-pack/preview";
  if (name.startsWith("pack-page") || name.startsWith("token-pay")) return packPath("fixture");
  if (name.startsWith("pack-or-pump")) return packOrPumpPath("fixture");
  if (name === "packs-share" || name.startsWith("home")) return TOKEN_PAGE;
  if (name.startsWith("split-choose") || name.startsWith("split-token")) return splitPackPath("fixture");
  if (name === "bet-position") return betPath({ card: "fixture", loanNumber: 1n });
  if (name.startsWith("split-")) return splitPath("fixture");
  if (name.startsWith("direct-bets")) return PREDICTIONS;
  if (name.startsWith("market")) return marketPath("fixture");
  if (name.startsWith("positions")) return POSITIONS;
  if (name.startsWith("yours") || name.startsWith("owned-empty")) return CARDS;
  if (
    name === "pouches" ||
    name === "rarity" ||
    name === "skeletons" ||
    name === "sweep" ||
    name === "busy-buttons"
  )
    return undefined;
  return cardPath("fixture");
}

export function fixtureNetwork(path: string): Network | undefined {
  return /^\/dev\/screens\/[^/]*-mainnet$/.test(path) ? "mainnet" : undefined;
}
