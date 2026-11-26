import { type CSSProperties, useEffect, useState } from "react";

export const STILL_LOADING_MS = 8000;

/** One block of a loading screen: the shape of what is coming, with a subtle shimmer (still under reduced motion). */
export function Skeleton({ className, style }: { className?: string; style?: CSSProperties }) {
  return <span className={className ? `sk ${className}` : "sk"} style={style} aria-hidden="true" />;
}

/**
 * After about 8 s a skeleton says so in words, with a Retry: a shimmer that has stopped and says nothing reads as broken. It
 * lives only while the skeleton does, so the clock starts again with each load.
 */
function StillLoading({ onRetry }: { onRetry?: () => void }) {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setLate(true), STILL_LOADING_MS);
    return () => clearTimeout(t);
  }, []);
  if (!late) return null;
  return (
    <p className="sk-still" role="status">
      Still loading
      <button type="button" className="link-btn" onClick={onRetry ?? (() => window.location.reload())}>
        Retry
      </button>
    </p>
  );
}

const Status = ({ children }: { children: string }) => (
  <span className="visually-hidden" role="status">
    {children}
  </span>
);

/** The first screen while the packs are read: a pack, its name, its facts, the Rip button and the tabs, where they will be. */
export function PacksSkeleton({ onRetry }: { onRetry?: () => void } = {}) {
  return (
    <div className="sk-packs" aria-busy="true">
      <Status>Finding packs</Status>
      <StillLoading {...(onRetry ? { onRetry } : {})} />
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
export function CardScreenSkeleton({ label, onRetry }: { label: string; onRetry?: () => void }) {
  return (
    <main className="screen sk-card" aria-busy="true">
      <Status>{label}</Status>
      <StillLoading {...(onRetry ? { onRetry } : {})} />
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
    <div aria-busy="true">
      <Status>Reading your Cards</Status>
      <ul className="yours-rows">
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
      <StillLoading />
    </div>
  );
}

/** The grid of cards under a pack while its first page is read. */
export function GridSkeleton() {
  return (
    <div aria-busy="true">
      <Status>Loading</Status>
      <ul className="card-grid">
        {[0, 1, 2, 3].map((i) => (
          <li key={i} className="grid-card">
            <Skeleton className="sk-grid-slab" />
            <Skeleton style={{ width: "85%", height: 16 }} />
            <Skeleton style={{ width: "40%", height: 18 }} />
          </li>
        ))}
      </ul>
      <StillLoading />
    </div>
  );
}

/** The chart area while a range or a market is read: the chart's own height, so it never collapses to nothing. */
export function ChartSkeleton({ overlay }: { overlay?: boolean } = {}) {
  return (
    <div className={overlay ? "ticket-chart sk-chart sk-overlay" : "ticket-chart sk-chart"} aria-busy="true">
      <Status>Loading the price history</Status>
      <StillLoading />
      <Skeleton className="sk-chart-box" />
    </div>
  );
}
