import { scallopPath } from "@/lib/scallop";

const W = 400;
const H = 528;
const PATH = scallopPath(W, H);

/** The amber scalloped shape with the Player's Card tilted over it. `dim` greys the Card after a sale. */
export function Art({
  image,
  name,
  dim,
  chip,
  spin,
}: {
  image?: string;
  name?: string;
  dim?: boolean;
  chip?: string;
  spin?: boolean;
}) {
  return (
    <div className="art">
      <svg
        className={spin ? "scallop spin" : "scallop"}
        viewBox={`0 0 ${W} ${H}`}
        aria-hidden="true"
        focusable="false"
      >
        <path d={PATH} />
      </svg>
      {image ? (
        <div className={dim ? "slab dim" : "slab"}>
          {/* biome-ignore lint/performance/noImgElement: the image is the Player's own Card from Collector Crypt */}
          <img src={image} alt={name ?? "Your Card"} />
          {chip ? <span className="chip-sold">{chip}</span> : null}
        </div>
      ) : null}
    </div>
  );
}
