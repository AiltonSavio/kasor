import { expect, it } from "vitest";
import { mintPath, mintProblem } from "@/lib/tokenPack/mintPath";

const bonk = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

it("takes the token page with its Pack and an unpaid checkout this tab opened", () => {
  expect(mintPath(bonk, "pokemon_25")).toBe(`/tokens/${bonk}?pack=pokemon_25`);
  expect(mintProblem({ token: bonk, pack: "pokemon_25" })).toBeUndefined();
  expect(mintProblem({ token: bonk, pack: "pokemon_25", session: "a".repeat(32) })).toBeUndefined();
});

it.each([
  ["a second mint", { token: [bonk, bonk] }],
  ["a destination", { token: bonk, destination: bonk }],
  ["a malformed checkout", { token: bonk, session: "nope" }],
  ["two checkouts", { token: bonk, session: ["a".repeat(32), "b".repeat(32)] }],
])("refuses a token link with %s", (_, query) => {
  expect(mintProblem(query)).toBe("Conflicting token parameters. Open a link with just one mint.");
});
