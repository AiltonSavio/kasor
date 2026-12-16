import type { Address } from "@solana/kit";
import type { CompressedCard } from "./compressed";
import { getDrawCompressedInstructions } from "./compressedLoan";
import { getDrawInstructions } from "./draw";
import { getDrawLegacyInstructions } from "./legacy";
import { getDrawPnftInstructions } from "./pnft";
import { findPoolTokenAddress } from "./pool";

export type DrawCard =
  | { standard: "core"; collection: Address }
  | { standard: "pnft" }
  | { standard: "legacy" }
  | { standard: "compressed"; leaf: CompressedCard };

type Tables = Record<Address, Address[]>;

/** The same standard selects the instructions and the table used to compile them. */
export async function buildDraw(
  input: Parameters<typeof getDrawPnftInstructions>[0],
  card: DrawCard,
  tables: { lookupTables?: Tables; pnftLookupTables?: Tables; compressedLookupTables?: Tables },
) {
  switch (card.standard) {
    case "core":
      return {
        instructions: await getDrawInstructions({
          ...input,
          collection: card.collection,
          poolToken: await findPoolTokenAddress(input.usdcMint),
        }),
        tables: tables.lookupTables,
      };
    case "pnft":
      return { instructions: await getDrawPnftInstructions(input), tables: tables.pnftLookupTables };
    case "legacy":
      return { instructions: await getDrawLegacyInstructions(input), tables: tables.pnftLookupTables };
    case "compressed":
      if (card.leaf.card !== input.card) throw new Error("The leaf belongs to another Card");
      return {
        instructions: await getDrawCompressedInstructions({ ...input, card: card.leaf }),
        tables: tables.compressedLookupTables,
      };
  }
}
