import { isAddress } from "@solana/kit";

/** The one Solana address in a paste: a bare mint or a link that names it. None, or two different ones, give nothing. */
export function mintFromText(text: string): string | undefined {
  const found = new Set(text.split(/[^1-9A-HJ-NP-Za-km-z]+/).filter((word) => isAddress(word)));
  return found.size === 1 ? [...found][0] : undefined;
}
