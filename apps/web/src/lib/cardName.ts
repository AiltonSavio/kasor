const ON_CHAIN_MAX = 32;

export function displayName(onChain: string, full: string | undefined): string {
  const continues =
    onChain.length >= ON_CHAIN_MAX && full?.toLowerCase().startsWith(onChain.trim().toLowerCase());
  return niceName(full && continues ? full : onChain);
}

export type TitleSize = "large" | "medium" | "small";

export function titleSize(name: string): TitleSize {
  return name.length <= 34 ? "large" : name.length <= 56 ? "medium" : "small";
}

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

export function tileName(full: string): { name: string; grade?: string } {
  const nice = niceName(full)
    .trim()
    .replace(/^\d{4}\s+#\S+\s+/, "");
  const graded = /\s+((?:PSA|BGS|CGC|SGC)\s+\d+(?:\.\d)?)(?=\s|$)/.exec(nice);
  if (!graded?.[1]) return { name: nice };
  return {
    name: `${nice.slice(0, graded.index)}${nice.slice(graded.index + graded[0].length)}`.trim(),
    grade: graded[1],
  };
}
