import { describe, expect, it } from "vitest";
import { MIN_GAP_SECONDS, shownForLoan } from "../src/lib/predict/rule";

const HOUR = 3600n;
const NOW = 1_795_000_000n;
// A Loan with a full Deadline ahead: 64 hours from now.
const DEADLINE = NOW + 64n * HOUR;

describe("the time rule: a market closes at least 24 hours before the Loan's Deadline", () => {
  it("the gap is 24 hours", () => {
    expect(MIN_GAP_SECONDS).toBe(24n * HOUR);
  });

  it("shows a market that closes exactly 24 hours before the Deadline", () => {
    expect(
      shownForLoan({ kind: "sports", closeTime: DEADLINE - 24n * HOUR, now: NOW, deadline: DEADLINE }),
    ).toBe(true);
  });

  it("hides one that closes 23 hours 59 minutes before the Deadline", () => {
    const closeTime = DEADLINE - 23n * HOUR - 59n * 60n;
    expect(shownForLoan({ kind: "sports", closeTime, now: NOW, deadline: DEADLINE })).toBe(false);
    expect(shownForLoan({ kind: "crypto", closeTime, now: NOW, deadline: DEADLINE })).toBe(false);
  });

  it("hides one that closes one second inside the gap and shows one a second outside it", () => {
    expect(
      shownForLoan({ kind: "crypto", closeTime: DEADLINE - 24n * HOUR + 1n, now: NOW, deadline: DEADLINE }),
    ).toBe(false);
    expect(
      shownForLoan({ kind: "crypto", closeTime: DEADLINE - 24n * HOUR - 1n, now: NOW, deadline: DEADLINE }),
    ).toBe(true);
  });

  it("shows a round at any time, including one that closes after the Deadline", () => {
    expect(shownForLoan({ kind: "round", closeTime: NOW + 10n * 60n, now: NOW, deadline: DEADLINE })).toBe(
      true,
    );
    expect(shownForLoan({ kind: "round", closeTime: DEADLINE - 60n, now: NOW, deadline: DEADLINE })).toBe(
      true,
    );
    expect(
      shownForLoan({ kind: "round", closeTime: DEADLINE + 10n * 60n, now: NOW, deadline: DEADLINE }),
    ).toBe(true);
  });

  it("with under 24 hours to the Deadline shows only rounds", () => {
    const deadline = NOW + 23n * HOUR + 59n * 60n;
    expect(shownForLoan({ kind: "sports", closeTime: NOW + 1n * HOUR, now: NOW, deadline })).toBe(false);
    expect(shownForLoan({ kind: "crypto", closeTime: NOW + 60n, now: NOW, deadline })).toBe(false);
    expect(shownForLoan({ kind: "round", closeTime: NOW + 15n * 60n, now: NOW, deadline })).toBe(true);
  });

  it("with exactly 24 hours to the Deadline a market must close this second, so none is shown", () => {
    const deadline = NOW + 24n * HOUR;
    expect(shownForLoan({ kind: "sports", closeTime: NOW, now: NOW, deadline })).toBe(false);
    expect(shownForLoan({ kind: "sports", closeTime: NOW + 1n, now: NOW, deadline })).toBe(false);
  });

  it("never shows a market whose close time has passed or is this second, whatever the kind", () => {
    expect(shownForLoan({ kind: "sports", closeTime: NOW, now: NOW, deadline: DEADLINE })).toBe(false);
    expect(shownForLoan({ kind: "crypto", closeTime: NOW - 1n, now: NOW, deadline: DEADLINE })).toBe(false);
    expect(shownForLoan({ kind: "round", closeTime: NOW, now: NOW, deadline: DEADLINE })).toBe(false);
  });

  it("counts the gap from each Loan's own Deadline, so a Card borrowed against on its second day sees fewer markets", () => {
    // One Card, one Deadline (64 hours after the pull); two Loans opened a day apart.
    const early = { now: NOW, deadline: DEADLINE };
    const late = { now: NOW + 24n * HOUR, deadline: DEADLINE };
    const closesAtHour20 = NOW + 20n * HOUR;
    const closesAtHour35 = NOW + 35n * HOUR;
    const closesAtHour45 = NOW + 45n * HOUR; // inside the 24-hour gap before the Deadline
    expect(shownForLoan({ kind: "sports", closeTime: closesAtHour20, ...early })).toBe(true);
    expect(shownForLoan({ kind: "sports", closeTime: closesAtHour20, ...late })).toBe(false); // already closed
    expect(shownForLoan({ kind: "sports", closeTime: closesAtHour35, ...late })).toBe(true);
    expect(shownForLoan({ kind: "sports", closeTime: closesAtHour45, ...early })).toBe(false);
    expect(shownForLoan({ kind: "sports", closeTime: closesAtHour45, ...late })).toBe(false);
  });

  it("takes a shorter gap when given one, as the sandbox does for its 15-minute Loans", () => {
    const deadline = NOW + 15n * 60n;
    const gap = 120n;
    expect(shownForLoan({ kind: "crypto", closeTime: deadline - gap, now: NOW, deadline, gap })).toBe(true);
    expect(shownForLoan({ kind: "crypto", closeTime: deadline - gap + 1n, now: NOW, deadline, gap })).toBe(
      false,
    );
    // without it the real gap applies and nothing fits a 15-minute Loan
    expect(shownForLoan({ kind: "crypto", closeTime: NOW + 600n, now: NOW, deadline })).toBe(false);
  });
});
