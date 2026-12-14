import {
  CARD_ICON,
  categoryIcon,
  ICON_IDS,
  ICON_STROKE,
  ICON_VIEW,
  ICON_ZOOM,
  type IconShape,
} from "@/lib/categoryIcon";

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
        <IconPaths shapes={shapes} zoom={zoom} />
      </g>
    </svg>
  );
}

/** An icon's shapes in its 240-unit box: lines and solids in the current colour, accents in their own. */
export function IconPaths({ shapes, zoom = 1 }: { shapes: IconShape[]; zoom?: number }) {
  return shapes.map((s) => (
    <path
      key={`${s.kind}${s.d}`}
      d={s.d}
      fill={s.kind === "accent" ? s.colour : s.kind === "solid" ? "currentColor" : "none"}
      stroke={s.kind === "line" ? "currentColor" : s.kind === "accent-line" ? s.colour : undefined}
      strokeWidth={s.kind === "line" || s.kind === "accent-line" ? ICON_STROKE / zoom : undefined}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ));
}

export const GLYPH_IDS: readonly string[] = [...new Set([...ICON_IDS, ...Object.keys(PATHS)])];
