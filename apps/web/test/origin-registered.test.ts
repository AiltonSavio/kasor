import { expect, it } from "vitest";
import { registered } from "../scripts/origin-ready.mjs";

it("waits for the background work to register before the origin opens its port", async () => {
  const key = Symbol("late");
  const hook = async () => {};
  setTimeout(() => Reflect.set(globalThis, key, hook), 120);
  expect(await registered(key, 2000)).toBe(hook);
  Reflect.deleteProperty(globalThis, key);
});

it("gives up when the background work never registers", async () => {
  expect(await registered(Symbol("never"), 100)).toBeUndefined();
});
