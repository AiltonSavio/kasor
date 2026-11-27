import {
  CARD_ICON,
  categoryIcon,
  ICON_IDS,
  ICON_STROKE,
  ICON_VIEW,
  ICON_ZOOM,
  type IconShape,
} from "@/lib/categoryIcon";

/**
 * The line glyphs on a 24-unit grid for the categories without a theme icon of their own (Sports, Anime, Comic); the rest
 * draw their icon from the packs' centre objects (`lib/categoryIcon.ts`).
 */
const PATHS: Record<string, string[]> = {
  sports: [
    "M8 4h8v5a4 4 0 0 1-8 0z",
    "M8 6H5v1a3 3 0 0 0 3 3M16 6h3v1a3 3 0 0 1-3 3",
    "M12 13v4",
    "M8.5 20.5h7l-1-3.5h-5z",
  ],
  anime: ["M12 3l2.2 5.6 6 .4-4.6 3.8 1.5 5.8L12 15.4l-5.1 3.2 1.5-5.8L3.8 9l6-.4z"],
  comic: ["M4 5h16v10H10l-4 4v-4H4z", "M8 9h8M8 12h5"],
};

/**
 * A category's icon for the pack filter: the object on its packs, simplified to two tones that read at 18 px, the outline in
 * the chip's ink (`currentColor`) and one accent in the object's own colour.
 */
export function CategoryGlyph({ id }: { id: string }) {
  const lines = PATHS[id];
  if (lines) {
    return (
      <svg className="chip-glyph" width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        {lines.map((d) => (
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
  return (
    <IconSvg
      className="chip-glyph"
      size={18}
      id={id}
      shapes={ICON_IDS.includes(id) ? categoryIcon(id) : CARD_ICON()}
      zoom={ICON_ZOOM[id] ?? 1}
    />
  );
}

/** Draws two-tone icon shapes (the outline in `currentColor`, the accents in their colours) in the 240 icon view. */
export function IconSvg({
  shapes,
  size,
  className,
  id,
  zoom = 1,
}: {
  shapes: IconShape[];
  size: number;
  className: string;
  id?: string;
  zoom?: number;
}) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox={`0 0 ${ICON_VIEW} ${ICON_VIEW}`}
      aria-hidden="true"
      data-icon={id}
    >
      <g
        transform={`translate(${ICON_VIEW / 2} ${ICON_VIEW / 2}) scale(${zoom}) translate(${-ICON_VIEW / 2} ${-ICON_VIEW / 2})`}
      >
        {shapes.map((s) => (
          <path
            key={`${s.kind}${s.d}`}
            d={s.d}
            fill={
              s.kind === "accent" || s.kind === "accent-knock"
                ? s.colour
                : s.kind === "solid"
                  ? "currentColor"
                  : "none"
            }
            fillRule={s.kind === "accent-knock" ? "evenodd" : undefined}
            stroke={s.kind === "line" ? "currentColor" : s.kind === "accent-line" ? s.colour : undefined}
            strokeWidth={s.kind === "line" || s.kind === "accent-line" ? ICON_STROKE / zoom : undefined}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}
      </g>
    </svg>
  );
}

/** Every chip id the category table knows has its own icon or glyph (checked by a test). */
export const GLYPH_IDS: readonly string[] = [...new Set([...ICON_IDS, ...Object.keys(PATHS)])];
