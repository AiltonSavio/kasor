import { describe, expect, it } from "vitest";
import { outcomeIcon, paysLine, questionOf, roundWindow, sublineOf } from "../src/lib/predict/question";

describe("the market is asked as a question", () => {
  it("an Up or Down round asks about its end time", () => {
    expect(questionOf("Bitcoin Up or Down - November 26, 9:00AM-9:15AM ET")).toBe(
      "Bitcoin up or down by 9:15 AM ET?",
    );
    expect(questionOf("Ethereum Up or Down - November 26, 10AM ET")).toBe("Ethereum up or down by 10 AM ET?");
  });

  it("a title that is already a question stays, with a strike in place of its blank", () => {
    expect(questionOf("Bitcoin above $100k on Friday?")).toBe("Bitcoin above $100k on Friday?");
    expect(questionOf("Bitcoin above ___ on November 27?", "54,000")).toBe(
      "Bitcoin above 54,000 on November 27?",
    );
    expect(questionOf("Will Hylo launch a token by ___?")).toBe("Will Hylo launch a token by …?");
  });

  it("a game asks who wins, without its league", () => {
    expect(questionOf("Harbor Gulls vs Ridge Wolves")).toBe("Who wins, Harbor Gulls or Ridge Wolves?");
    expect(questionOf("SHL: Timrå vs. Färjestad")).toBe("Who wins, Timrå or Färjestad?");
  });

  it("anything else becomes a question by its mark", () => {
    expect(questionOf("Bitcoin vs. Gold vs. S&P 500 in 2026")).toBe("Bitcoin vs. Gold vs. S&P 500 in 2026?");
  });
});

describe("the line under the question", () => {
  it("names the series or the kind, and when it closes", () => {
    expect(sublineOf("Bitcoin Up or Down - November 26, 9:00AM-9:15AM ET", "round", "closes in 5 min")).toBe(
      "Bitcoin Up or Down · Closes in 5 min",
    );
    expect(sublineOf("SHL: Timrå vs. Färjestad", "sports", "closes in 3 h")).toBe("SHL · Closes in 3 h");
    expect(sublineOf("Harbor Gulls vs Ridge Wolves", "sports", "closes in 5 h")).toBe("Game · Closes in 5 h");
    expect(sublineOf("Bitcoin above $100k on Friday?", "crypto", "closes in 1 d")).toBe(
      "Crypto · Closes in 1 d",
    );
  });

  it("a round shows its window", () => {
    expect(roundWindow("Bitcoin Up or Down - November 26, 9:00AM-9:15AM ET")).toBe("9:00–9:15 AM ET");
    expect(roundWindow("Harbor Gulls vs Ridge Wolves")).toBeUndefined();
  });
});

describe("the answer keys and the receipt", () => {
  it("Up and Yes point up, Down and No point down, a team has no arrow", () => {
    expect(outcomeIcon("Up")).toBe("up");
    expect(outcomeIcon("Yes")).toBe("up");
    expect(outcomeIcon("Down")).toBe("down");
    expect(outcomeIcon("No")).toBe("down");
    expect(outcomeIcon("Harbor Gulls")).toBeUndefined();
  });

  it("says what the bet pays and on what", () => {
    // Neutral wording for any answer: "if Eagles wins" reads wrong for a team (phone test 2026-11-26, defect 11).
    expect(paysLine("Up", "$24.14")).toBe("Pays $24.14 on Up");
    expect(paysLine("Eagles", "$23.19")).toBe("Pays $23.19 on Eagles");
    expect(paysLine("Yes", "$18.24")).toBe("Pays $18.24 on Yes");
  });
});
