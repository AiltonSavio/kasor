import { describe, expect, it } from "vitest";
import { outcomeIcon, paysLine, questionOf, sublineOf } from "../src/lib/predict/question";

describe("the market is asked as a question", () => {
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
    expect(sublineOf("SHL: Timrå vs. Färjestad", "sports", "closes in 3 h")).toBe("SHL · Closes in 3 h");
    expect(sublineOf("Harbor Gulls vs Ridge Wolves", "sports", "closes in 5 h")).toBe("Game · Closes in 5 h");
    expect(sublineOf("Bitcoin above $100k on Friday?", "crypto", "closes in 1 d")).toBe(
      "Crypto · Closes in 1 d",
    );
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
    expect(paysLine("Up", "$24.14")).toBe("Pays $24.14 on Up");
    expect(paysLine("Eagles", "$23.19")).toBe("Pays $23.19 on Eagles");
    expect(paysLine("Yes", "$18.24")).toBe("Pays $18.24 on Yes");
  });
});
