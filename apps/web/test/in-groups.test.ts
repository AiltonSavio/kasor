import { expect, it } from "vitest";
import { inGroups } from "../src/lib/inGroups";

it("keeps at most a group's size of reads in flight and answers in the items' order", async () => {
  let inFlight = 0;
  let most = 0;
  const answers = await inGroups([5, 1, 4, 2, 3, 0, 6], 3, async (n, index) => {
    inFlight++;
    most = Math.max(most, inFlight);
    await new Promise((done) => setTimeout(done, n));
    inFlight--;
    return `${index}:${n}`;
  });
  expect(most).toBe(3);
  expect(answers).toEqual(["0:5", "1:1", "2:4", "3:2", "4:3", "5:0", "6:6"]);
});

it("answers nothing for no items", async () => {
  expect(await inGroups([], 4, async () => 1)).toEqual([]);
});
