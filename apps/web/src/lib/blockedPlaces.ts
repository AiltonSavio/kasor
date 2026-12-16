/**
 * Where the mainnet app is closed: the places Jupiter's terms bar (every token sale swaps through Jupiter), read
 * 2026-12-16. "The Republic of China" there is read as both China and Taiwan. Codes are Cloudflare's: ISO 3166-1 for a
 * country, ISO 3166-2 (without the country) for a region. The block and the Terms both read this one list.
 */
export const BLOCKED_COUNTRIES: readonly { code: string; name: string }[] = [
  { code: "US", name: "the United States" },
  { code: "CN", name: "China" },
  { code: "TW", name: "Taiwan" },
  { code: "SG", name: "Singapore" },
  { code: "MM", name: "Myanmar" },
  { code: "CI", name: "Côte d'Ivoire" },
  { code: "CU", name: "Cuba" },
  { code: "CD", name: "the Democratic Republic of the Congo" },
  { code: "IR", name: "Iran" },
  { code: "IQ", name: "Iraq" },
  { code: "LY", name: "Libya" },
  { code: "ML", name: "Mali" },
  { code: "NI", name: "Nicaragua" },
  { code: "KP", name: "North Korea" },
  { code: "SO", name: "Somalia" },
  { code: "SD", name: "Sudan" },
  { code: "SY", name: "Syria" },
  { code: "YE", name: "Yemen" },
  { code: "ZW", name: "Zimbabwe" },
];

/** Regions under broad US sanctions inside a country that is otherwise served. */
export const BLOCKED_REGIONS: readonly { country: string; region: string; name: string }[] = [
  { country: "UA", region: "43", name: "Crimea" },
  { country: "UA", region: "40", name: "Sevastopol" },
  { country: "UA", region: "14", name: "Donetsk" },
  { country: "UA", region: "09", name: "Luhansk" },
];

export const isBlocked = (country: string | undefined, region: string | undefined): boolean =>
  BLOCKED_COUNTRIES.some((c) => c.code === country) ||
  BLOCKED_REGIONS.some((r) => r.country === country && r.region === region);

const list = (names: string[]) => `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/** The places, in words, as the Terms name them. */
export const blockedPlacesInWords = (): string =>
  `${list(BLOCKED_COUNTRIES.map((c) => c.name))}, and the ${list(BLOCKED_REGIONS.map((r) => r.name))} regions of Ukraine`;
