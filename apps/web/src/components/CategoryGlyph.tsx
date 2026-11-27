/**
 * A category's own line glyph for the pack filter: original drawings on a 24-unit grid, stroked in the chip's ink. Never a
 * franchise mark: Pokémon is a neutral four-point sparkle, the sports are their field gear, not a ball with bands.
 */
const PATHS: Record<string, string[]> = {
  pokemon: ["M12 3.5l1.9 6.6 6.6 1.9-6.6 1.9-1.9 6.6-1.9-6.6-6.6-1.9 6.6-1.9z", "M18.5 3.5v3M17 5h3"],
  onepiece: [
    "M12 5.5v15",
    "M9 8.5h6",
    "M5.5 13.5c0 4 3 7 6.5 7s6.5-3 6.5-7",
    "M4 15l1.5-1.5L7 15",
    "M17 15l1.5-1.5L20 15",
    "M12 3.2a1.4 1.4 0 1 0 0 2.8 1.4 1.4 0 0 0 0-2.8z",
  ],
  riftbound: ["M12 3l4.5 6-4.5 12-4.5-12z", "M7.5 9h9", "M12 3v18"],
  lorcana: [
    "M3.5 7.5c3-1.2 5.8-1 8.5.8 2.7-1.8 5.5-2 8.5-.8v11c-3-1.2-5.8-1-8.5.8-2.7-1.8-5.5-2-8.5-.8z",
    "M12 8.3v11",
    "M12 2.5v2.5M10.8 3.7h2.4",
  ],
  dragonball: [
    "M5 17c0-5 4-9 8-9 3 0 5 2 5 4.5S16 17 13.5 17 10 15 10 13s1.5-3 3-3",
    "M18 12.5l2.5-1.5",
    "M5 17l-1.5 2.5",
  ],
  baseball: [
    "M5 19L16 8",
    "M14.5 6.5l3 3 2-2a2.1 2.1 0 0 0-3-3z",
    "M7.5 8.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z",
  ],
  football: ["M6 21V10", "M18 21V10", "M6 14h12", "M12 14V3", "M9 3h6"],
  basketball: ["M4 6.5h16", "M7 6.5l1.5 11h7l1.5-11", "M8 10.5h8", "M8.5 14h7", "M10 6.5l1 11M14 6.5l-1 11"],
  soccer: ["M3 19V7h18v12", "M3 11h18M3 15h18", "M7.5 7v12M12 7v12M16.5 7v12"],
  sports: [
    "M8 4h8v5a4 4 0 0 1-8 0z",
    "M8 6H5v1a3 3 0 0 0 3 3M16 6h3v1a3 3 0 0 1-3 3",
    "M12 13v4",
    "M8.5 20.5h7l-1-3.5h-5z",
  ],
  anime: ["M12 3l2.2 5.6 6 .4-4.6 3.8 1.5 5.8L12 15.4l-5.1 3.2 1.5-5.8L3.8 9l6-.4z"],
  comic: ["M4 5h16v10H10l-4 4v-4H4z", "M8 9h8M8 12h5"],
  mixed: ["M4 10h16v9.5H4z", "M4 10V8a4 4 0 0 1 4-4h8a4 4 0 0 1 4 4v2", "M10.5 10v3h3v-3", "M12 13v1.5"],
};
const CARD = [
  "M7 3.5h10a1.5 1.5 0 0 1 1.5 1.5v14a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 19V5A1.5 1.5 0 0 1 7 3.5z",
  "M8.5 8h7",
];

export function CategoryGlyph({ id }: { id: string }) {
  return (
    <svg className="chip-glyph" width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      {(PATHS[id] ?? CARD).map((d) => (
        <path
          key={d}
          d={d}
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </svg>
  );
}

/** Every chip id the category table knows has its own glyph (checked by a test). */
export const GLYPH_IDS: readonly string[] = Object.keys(PATHS);
