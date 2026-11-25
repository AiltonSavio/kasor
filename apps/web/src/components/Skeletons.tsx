import type { CSSProperties } from "react";

/** One block of a loading screen: the shape of what is coming, with a subtle shimmer (still under reduced motion). */
export function Skeleton({ className, style }: { className?: string; style?: CSSProperties }) {
  return <span className={className ? `sk ${className}` : "sk"} style={style} aria-hidden="true" />;
}

const Status = ({ children }: { children: string }) => (
  <span className="visually-hidden" role="status">
    {children}
  </span>
);

/** The first screen while the packs are read: a pack, its name, its facts, the Rip button and the tabs, where they will be. */
export function PacksSkeleton() {
  return (
    <div className="sk-packs" aria-busy="true">
      <Status>Finding packs</Status>
      <div className="sk-pack-stage">
        <Skeleton className="sk-pack" />
      </div>
      <div className="pack-info">
        <Skeleton style={{ width: "72%", height: 44 }} />
        <Skeleton style={{ width: "88%", height: 18 }} />
        <Skeleton className="sk-rip" />
      </div>
      <div className="sk-tabs">
        <Skeleton style={{ width: 96, height: 20 }} />
        <Skeleton style={{ width: 84, height: 20 }} />
      </div>
    </div>
  );
}

/** A Card's screen while it opens: the slab, its name, two tiles and the two actions. */
export function CardScreenSkeleton({ label }: { label: string }) {
  return (
    <main className="screen sk-card" aria-busy="true">
      <Status>{label}</Status>
      <Skeleton className="sk-slab" />
      <div className="sk-card-text">
        <Skeleton style={{ width: "80%", height: 30 }} />
        <Skeleton style={{ width: "50%", height: 18 }} />
      </div>
      <div className="stat-row">
        <Skeleton className="sk-tile" />
        <Skeleton className="sk-tile" />
      </div>
      <Skeleton className="sk-tile wide" />
      <Skeleton className="sk-rip" />
    </main>
  );
}

/** Rows of Your Cards while they are read: a thumbnail, a name and a figure. */
export function YoursSkeleton() {
  return (
    <ul className="yours-rows" aria-busy="true">
      <Status>Reading your Cards</Status>
      {[0, 1, 2].map((i) => (
        <li key={i} className="yours-row sk-row">
          <Skeleton className="sk-thumb" />
          <span className="yours-text">
            <Skeleton style={{ width: "70%", height: 20 }} />
            <Skeleton style={{ width: "40%", height: 16 }} />
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The grid of cards under a pack while its first page is read. */
export function GridSkeleton() {
  return (
    <ul className="card-grid" aria-busy="true">
      <Status>Loading</Status>
      {[0, 1, 2, 3].map((i) => (
        <li key={i} className="grid-card">
          <Skeleton className="sk-grid-slab" />
          <Skeleton style={{ width: "85%", height: 16 }} />
          <Skeleton style={{ width: "40%", height: 18 }} />
        </li>
      ))}
    </ul>
  );
}

/** The chart area while a range or a market is read: the chart's own height, so it never collapses to nothing. */
export function ChartSkeleton({ overlay }: { overlay?: boolean } = {}) {
  return (
    <div className={overlay ? "ticket-chart sk-chart sk-overlay" : "ticket-chart sk-chart"} aria-busy="true">
      <Status>Loading the price history</Status>
      <Skeleton className="sk-chart-box" />
    </div>
  );
}
