import { describe, expect, it } from "vitest";
import {
  leaveToast,
  MAX_TOASTS,
  pushToast,
  removeToast,
  SWIPE_DISMISS_PX,
  TOAST_MS,
} from "../src/lib/toasts";

describe("toasts", () => {
  it("a new toast joins the stack and only the newest few stay", () => {
    let list = pushToast([], 1, "a");
    for (let i = 2; i <= 5; i++) list = pushToast(list, i, `t${i}`);
    expect(list).toHaveLength(MAX_TOASTS);
    expect(list.map((t) => t.id)).toEqual([3, 4, 5]);
  });

  it("a toast leaves first and is removed after its exit", () => {
    const list = pushToast(pushToast([], 1, "a"), 2, "b");
    const leaving = leaveToast(list, 1);
    expect(leaving.find((t) => t.id === 1)?.leaving).toBe(true);
    expect(leaving.find((t) => t.id === 2)?.leaving).toBe(false);
    expect(removeToast(leaving, 1).map((t) => t.id)).toEqual([2]);
  });

  it("stays three seconds and is dismissed by a swipe down of 40 px", () => {
    expect(TOAST_MS).toBe(3000);
    expect(SWIPE_DISMISS_PX).toBe(40);
  });
});
