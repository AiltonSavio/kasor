import type { Network } from "@/lib/config";
import {
  CARDS,
  CHECK_WALLET,
  CHECKOUT,
  CREATOR_PAGES,
  cardPath,
  DEVELOPERS_CHECKOUT,
  gamesPath,
  HOME,
  LEADERBOARD,
  mintPath,
  resultPath,
  splitPackPath,
  splitPath,
  TOKENS,
} from "@/lib/routes";

const TOKEN_PAGE = mintPath("fixture");

export function fixtureStandsFor(path: string): string | undefined {
  const [, dev, group, name = ""] = path.split("/");
  if (dev !== "dev") return undefined;
  if (group === "wallet-preview") return CHECK_WALLET;
  if (group === "checkout") return CHECKOUT;
  if (group === "developers") return DEVELOPERS_CHECKOUT;
  if (group === "creator-entry") return "/token-pack/preview";
  if (group === "board") return LEADERBOARD;
  if (group === "results") return resultPath("fixture");
  if (group === "games")
    return ["automatic", "default", "compare", "gallery", "showcase"].includes(name)
      ? TOKEN_PAGE
      : gamesPath("fixture", "fixture");
  if (group === "token-page") return TOKEN_PAGE;
  if (group === "guide" || group === "rip3d" || group === "token-seal") return undefined;
  if (group !== "screens") return cardPath("fixture");
  if (name === "home") return HOME;
  if (name === "wallet-link") return "/open/fixture";
  if (name.startsWith("your-pages")) return CREATOR_PAGES;
  if (name.startsWith("my-tokens") || name.startsWith("tokens-")) return TOKENS;
  if (name.startsWith("creator-") || name.startsWith("studio-")) return "/token-pack/preview";
  if (
    name.startsWith("token-layout-") ||
    name.startsWith("token-shelf-") ||
    name.startsWith("token-pay") ||
    name === "packs-share"
  )
    return TOKEN_PAGE;
  if (name.startsWith("split-choose") || name.startsWith("split-token")) return splitPackPath("fixture");
  if (name.startsWith("split-")) return splitPath("fixture");
  if (name.startsWith("yours") || name.startsWith("owned-empty")) return CARDS;
  if (name === "pouches" || name === "busy-buttons") return undefined;
  return cardPath("fixture");
}

export function fixtureNetwork(path: string): Network | undefined {
  return /^\/dev\/screens\/[^/]*-mainnet$/.test(path) ? "mainnet" : undefined;
}
