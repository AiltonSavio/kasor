import type { CardInfo } from "../src/lib/cardInfo";
import { CcError } from "../src/lib/cc";

const required = [
  "PNFT_REVIEWED_RULE_SET_REVISION",
  "PNFT_LOOKUP_TABLE",
  "CC_BUYBACK_PROGRAM_HASH",
  "ALERT_WEBHOOK_URL",
];

export function pnftPlan(env: Record<string, string | undefined>) {
  if (env.CARD_STANDARD === undefined || env.CARD_STANDARD === "core") return undefined;
  if (env.CARD_STANDARD !== "pnft") throw new Error("CARD_STANDARD must be core or pnft");
  const missing = required.filter((name) => !env[name]?.trim());
  if (missing.length) throw new Error(`Missing Attestor settings: ${missing.join(", ")}`);

  const cap = env.MAX_RIPS ?? "3";
  // On devnet only eipokemon_2500 still pulls pNFTs (30 of its last 50 on the winners feed, 2026-12-16); the
  // cheaper machines pulled 17 Core Cards in a row. The run pays for 2,500 USDC Packs.
  // The faucet encodes base units as u64. Reserve 50 USDC for the repayment fee.
  const count = /^\d+$/.test(cap) ? BigInt(cap) : 0n;
  const usdc = count * 2500n + 50n;
  if (count < 1n || usdc * 1_000_000n >= 2n ** 64n) {
    throw new Error("MAX_RIPS must be a positive integer within the faucet limit");
  }
  return { maxRips: Number(count), usdc };
}

export async function ripInOrder<T>(machines: readonly string[], rip: (code: string) => Promise<T>) {
  for (const code of machines) {
    try {
      return await rip(code);
    } catch (e) {
      if (!(e instanceof CcError && e.machineEmpty)) throw e;
    }
  }
  throw new Error("Every known pack machine is empty");
}

export async function ripUntilPnft<T extends { card: { address: string } }>(
  maxRips: number,
  rip: (code: string) => Promise<T>,
  read: (mint: string) => Promise<Pick<CardInfo, "standard" | "ruleSet">>,
  skipped: (mint: string, standard: CardInfo["standard"]) => void,
) {
  for (let spent = 0; spent < maxRips; spent++) {
    const reveal = await ripInOrder(["eipokemon_2500", "eipokemon_1000"], rip);
    const mint = reveal.card.address;
    const { standard, ruleSet } = await read(mint);
    if (standard === "pnft") return { reveal, target: { standard, ruleSet: ruleSet ?? null } as const };
    skipped(mint, standard);
  }
  throw new Error(`Spent ${maxRips} ${maxRips === 1 ? "Pack" : "Packs"} without a pNFT`);
}
