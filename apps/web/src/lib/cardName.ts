/**
 * The name to show: the on-chain name is cut at 32 characters, so when Collector Crypt's full name continues it
 * (ignoring case) the full one is shown; otherwise the on-chain name stays.
 */
export function displayName(onChain: string, full: string | undefined): string {
  if (!full || onChain.length < 32) return niceName(onChain);
  return niceName(full.toLowerCase().startsWith(onChain.toLowerCase()) ? full : onChain);
}

export type TitleSize = "large" | "medium" | "small";

/** The title steps down with the name's length so a long one does not push the figures below it off the first view. */
export function titleSize(name: string): TitleSize {
  return name.length <= 34 ? "large" : name.length <= 56 ? "medium" : "small";
}

/** Grading and card-type words that stay in capitals wherever they appear. */
const KEEP = new Set([
  "PSA",
  "BGS",
  "CGC",
  "SGC",
  "TCG",
  "VMAX",
  "VSTAR",
  "GX",
  "EX",
  "MT",
  "NM",
  "JP",
  "JPN",
  "USA",
  "TAG",
]);

/**
 * Collector Crypt writes some names in capitals. Each word of three letters or more that is all capitals becomes
 * Title case, except grading words (PSA, BGS, CGC), card types (EX, GX, VMAX), Roman numerals and anything with a digit or
 * a "#": "2024 #CPABM BRADEN MONTGOMERY PSA 9" reads "2024 #CPABM Braden Montgomery PSA 9". Words of one or two letters
 * and mixed-case words are left alone.
 */
export function niceName(name: string): string {
  return name.replace(/[A-Z][A-Z'’]+(?:-[A-Z][A-Z'’]*)*/g, (word, offset: number) => {
    const before = name[offset - 1];
    const after = name[offset + word.length];
    if (before === "#" || (before !== undefined && /[0-9a-z]/i.test(before) && before !== " ")) return word;
    if (after !== undefined && /[0-9a-z]/i.test(after) && after !== " ") return word;
    if (word.replace(/[^A-Z]/g, "").length < 3 || KEEP.has(word) || /^[IVXLCDM]+$/.test(word)) return word;
    return word
      .toLowerCase()
      .replace(/(^|-)([a-z])/g, (_, sep: string, ch: string) => sep + ch.toUpperCase());
  });
}
