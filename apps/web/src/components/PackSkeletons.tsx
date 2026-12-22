import { buttonClass } from "./Button";
import { PackScreenShell } from "./PackScreenShell";
import { PinnedBar } from "./PinnedBar";
import { Busy, GridCards, Skeleton, SkInfo, SkLine } from "./Skeletons";
import { VaultStage } from "./VaultStage";
import "./odds.css";
import "./split-seats.css";

function PackSlot({ neighbour }: { neighbour?: boolean }) {
  return (
    <div className={neighbour ? "carousel-item sk-neighbour" : "carousel-item"}>
      <div className={neighbour ? "pack-lift" : "pack-lift selected"}>
        <div className="vault-case">
          <div className="vault-pack">
            <Skeleton className="sk-pack" />
          </div>
        </div>
      </div>
    </div>
  );
}

/** The token page's facts line while it waits: the top pull, then the sale, which a phone puts on a line of its own. */
function FactsSkeleton() {
  return (
    <p className="pack-facts">
      <SkLine width="9.5em" />
      <span className="facts-dot" aria-hidden="true">
        {" · "}
      </span>
      <span className="facts-sale">
        <SkLine width="12.5em" />
      </span>
    </p>
  );
}

function OddsSkeleton() {
  return (
    <div className="inside">
      <div className="odds-panel">
        <div className="odds-head">
          <p className="inside-line">
            <SkLine width="6em" />
            <SkInfo />
          </p>
        </div>
        <Skeleton className="odds-bar" />
        <ul className="odds-tiles">
          {[0, 1, 2, 3].map((i) => (
            <li key={i} className="odds-tile">
              <span className="odds-name">
                <SkLine width="5em" />
              </span>
              <span className="odds-value">
                <SkLine width="5em" />
              </span>
              <span className="odds-share">
                <SkLine width="2.4em" />
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function PackTabsSkeleton() {
  return (
    <section className="pack-tabs">
      <div className="tabs">
        <span className="tab on">
          <SkLine width="6.6em" />
        </span>
        <span className="tab">
          <SkLine width="6em" />
        </span>
      </div>
      <OddsSkeleton />
      <GridCards />
    </section>
  );
}

/** The wait for a token's page: its shelf of Packs, or with `pack` one Pack's own screen. */
export function TokenPacksSkeleton({
  label,
  header,
  pack,
}: {
  label: string;
  header?: boolean;
  pack?: boolean;
}) {
  return (
    <Busy label={label} className="sk-packs sk-token-packs">
      {header ? (
        <div className="tk-token" aria-hidden="true">
          <div className="tk-token-head">
            <Skeleton className="tk-logo sk-token-logo" />
            <div>
              <div className="tk-name">
                <SkLine width="4em" />
              </div>
              <SkLine width="7em" />
            </div>
          </div>
          <div className="mint-side">
            <SkLine width="14em" />
          </div>
        </div>
      ) : null}
      {pack ? (
        <PackScreenShell>
          <h2 className="pack-title">
            <SkLine width="5em" />
          </h2>
          <FactsSkeleton />
          <VaultStage className="pack-stage" spotlight={false}>
            <div className="pack-page-art">
              <Skeleton className="sk-pack" />
            </div>
          </VaultStage>
          <PackTabsSkeleton />
          <PinnedBar className="rip-bar">
            <RipButtonSkeleton />
          </PinnedBar>
        </PackScreenShell>
      ) : (
        <>
          <div className="tk-filters" aria-hidden="true">
            <div className="chips-row">
              <div className="chips">
                {[46, 104, 112, 100, 108].map((w) => (
                  <Skeleton key={w} className="sk-chip" style={{ width: w }} />
                ))}
              </div>
            </div>
          </div>
          <VaultStage className="carousel packs-free sk-carousel">
            <div className="carousel-viewport" aria-hidden="true">
              <PackSlot />
              <PackSlot neighbour />
            </div>
            <div className="dots" aria-hidden="true">
              {[0, 1, 2, 3].map((i) => (
                <span key={i} className={i === 0 ? "dot on" : "dot"} />
              ))}
            </div>
          </VaultStage>
          <div className="tk-pack pack-info">
            <h2 className="pack-title">
              <SkLine width="5em" />
            </h2>
            <FactsSkeleton />
            <RipButtonSkeleton />
          </div>
          <OddsSkeleton />
        </>
      )}
    </Busy>
  );
}

function RipButtonSkeleton() {
  return (
    <span className={buttonClass({ variant: "primary", className: "rip sk-btn" })} aria-hidden="true">
      {"\u00a0"}
    </span>
  );
}

export function SplitPanelSkeleton() {
  return (
    <Busy label="Loading split options" className="split-panel">
      <p className="split-title">
        <SkLine width="7em" />
      </p>

      <div className="split-answers" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="split-answer" />
        ))}
      </div>
      <span
        className={buttonClass({ variant: "primary", className: "split-take sk-btn" })}
        aria-hidden="true"
      >
        {"\u00a0"}
      </span>
      <div className="split-rule" aria-hidden="true">
        <SkLine width="12em" />
      </div>
    </Busy>
  );
}

export function SplitPageSkeleton() {
  return (
    <Busy label="Reading the split" className="sk-split">
      <div className="split-head">
        <p className="split-pack-name">
          <SkLine width="8em" />
        </p>
        <h1 className="split-title">
          <SkLine width="9em" />
        </h1>
        <p className="split-status">
          <SkLine width="10em" />
        </p>
      </div>
      <div className="split-stage-block">
        <VaultStage className="split-stage" spotlight={false}>
          <div className="split-pack-art">
            <Skeleton className="sk-pack" />
          </div>
        </VaultStage>
      </div>

      <div className="split-side">
        <div className="split-ledger">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="split-seat" />
          ))}
        </div>
        <span
          className={buttonClass({ variant: "primary", className: "split-invite sk-btn" })}
          aria-hidden="true"
        >
          {" "}
        </span>
        <div className="split-steps">
          <SkLine width="9em" />
          <SkLine width="6em" />
          <SkLine width="14em" />
        </div>
      </div>
    </Busy>
  );
}
