import { buttonClass } from "./Button";
import { Skeleton, SkLine } from "./Skeletons";

/** A market card's shape while markets load: apart from the card itself, so a loading list carries no market code. */
export function MarketCardSkeleton({ lead, titleLines = 2 }: { lead?: boolean; titleLines?: 1 | 2 }) {
  return (
    <div className={lead ? "mk lead" : "mk"}>
      <span className="mk-open">
        <Skeleton className="mk-pic" />
        <span className="mk-title">
          <SkLine width={lead ? "88%" : "76%"} />
          {titleLines === 2 && <SkLine width={lead ? "62%" : "48%"} />}
        </span>
        <span className="mk-meta">
          <SkLine width="40%" />
        </span>
      </span>
      <span className="mk-odds">
        <span className="mk-chance">
          <SkLine width="2.2em" />
        </span>
      </span>
      <span className="mk-sides">
        <span className={buttonClass({ size: "small", className: "sk" })} />
        <span className={buttonClass({ size: "small", className: "sk" })} />
      </span>
    </div>
  );
}
