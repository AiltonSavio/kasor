const RING = "M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0";

const PATHS = {
  rarity: ["M6.5 4h11l3.5 5-9 11L3 9z", "M3 9h18", "M10 4 8.5 9l3.5 11 3.5-11L14 4"],
  types: ["M3 12a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0-11 0", "M10 12a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0-11 0"],
  region: [
    "M12 21s-6.5-6.1-6.5-11a6.5 6.5 0 0 1 13 0c0 4.9-6.5 11-6.5 11z",
    "M9.5 10a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0",
  ],
  family: [
    "M12 3c1 3.5 5 5.6 5 10a5 5 0 0 1-10 0c0-2.4 1.3-4 2.6-5.2.3 1.7 1 2.8 2.2 3.2-.6-2.8-.4-5.4.2-8z",
  ],
  crew: [
    "M2.5 15.5c0 1.4 4.3 2.5 9.5 2.5s9.5-1.1 9.5-2.5-4.3-2.5-9.5-2.5-9.5 1.1-9.5 2.5z",
    "M7 14.2V11a5 5 0 0 1 10 0v3.2",
    "M7 12.2h10",
  ],
  role: ["M12 3l7 3v5c0 4.6-3 8.3-7 10-4-1.7-7-5.4-7-10V6z"],
  era: [
    "M4.5 6h15a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1z",
    "M3.5 10h17",
    "M8 3.5v4M16 3.5v4",
  ],
  gen1: [RING, "M3 12h6.5M14.5 12H21", "M9.5 12a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0"],
  "beat-the-pack": [
    "M5 6c0-1.7 3.1-3 7-3s7 1.3 7 3-3.1 3-7 3-7-1.3-7-3z",
    "M5 6v4c0 1.7 3.1 3 7 3s7-1.3 7-3V6",
    "M5 10v4c0 1.7 3.1 3 7 3s7-1.3 7-3v-4",
    "M5 14v4c0 1.7 3.1 3 7 3s7-1.3 7-3v-4",
  ],
  grade: [
    "M6.5 3h11a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z",
    "M5.5 7.5h13",
    "M12 10.5l1.1 2.3 2.4.3-1.8 1.6.5 2.4-2.2-1.2-2.2 1.2.5-2.4-1.8-1.6 2.4-.3z",
  ],
  tier: ["M12 3l9 5-9 5-9-5z", "M3 12l9 5 9-5", "M3 16l9 5 9-5"],
  clock: [RING, "M12 7v5l3.2 2"],
  refund: ["M9 14L4 9l5-5", "M4 9h10.5a5.5 5.5 0 0 1 0 11H11"],
  add: [RING, "M12 8v8M8 12h8"],
  invite: [
    "M12 3v12M7.5 7.5 12 3l4.5 4.5",
    "M8 10H6a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-9a1 1 0 0 0-1-1h-2",
  ],
  check: [RING, "M8 12.5l2.7 2.7L16 9.5"],
} satisfies Record<string, string[]>;

export type SplitIconName = keyof typeof PATHS;

export function SplitIcon({ name, size = 20 }: { name: SplitIconName; size?: number }) {
  return (
    <svg
      className="split-icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
