import { describe, expect, it } from "vitest";
import {
  dueAt,
  leaveToast,
  MAX_TOASTS,
  pauseToast,
  pushToast,
  removeToast,
  resumeToast,
  roleOf,
  SWIPE_DISMISS_PX,
  type Toast,
  type ToastKind,
} from "../src/lib/toasts";

const T0 = 1_000_000;
const push = (list: Toast[], id: number, kind: ToastKind, text: string, now = T0) =>
  pushToast(list, { id, kind, text }, now);
const ids = (list: Toast[]) => list.map((t) => t.id);
const one = (list: Toast[], id: number) => {
  const toast = list.find((t) => t.id === id);
  if (!toast) throw new Error(`no toast ${id}`);
  return toast;
};

describe("how long a toast stays", () => {
  it("a plain toast leaves after three seconds", () => {
    expect(dueAt(one(push([], 1, "plain", "Address copied"), 1))).toBe(T0 + 3000);
  });

  it("a warning stays eight seconds", () => {
    expect(dueAt(one(push([], 1, "warning", "The quote changed."), 1))).toBe(T0 + 8000);
  });

  it("an error stays until it is dismissed", () => {
    expect(dueAt(one(push([], 1, "error", "The sale was refused."), 1))).toBeUndefined();
  });

  it("a paused toast has no leaving time, and resumes with the time it had left", () => {
    const shown = push([], 1, "warning", "The quote changed.");
    const paused = pauseToast(shown, 1, T0 + 5000);
    expect(dueAt(one(paused, 1))).toBeUndefined();
    const resumed = resumeToast(paused, 1, T0 + 60_000);
    expect(dueAt(one(resumed, 1))).toBe(T0 + 60_000 + 3000);
  });

  it("pausing twice does not lose time, and resuming a running toast changes nothing", () => {
    const shown = push([], 1, "plain", "Address copied");
    const paused = pauseToast(pauseToast(shown, 1, T0 + 1000), 1, T0 + 2000);
    expect(dueAt(one(resumeToast(paused, 1, T0 + 5000), 1))).toBe(T0 + 5000 + 2000);
    expect(resumeToast(shown, 1, T0 + 2500)).toEqual(shown);
  });
});

describe("words a component holds", () => {
  it("stay until it lets go, whatever their kind", () => {
    const list = pushToast([], { id: 1, kind: "warning", text: "Still checking.", held: true }, T0);
    expect(dueAt(one(list, 1))).toBeUndefined();
  });

  it("stay held when the same words are said again in passing", () => {
    const held = pushToast([], { id: 1, kind: "warning", text: "Still checking.", held: true }, T0);
    expect(dueAt(one(push(held, 2, "warning", "Still checking."), 1))).toBeUndefined();
  });
});

describe("the same message twice", () => {
  it("does not start the clock of a toast the pointer is holding", () => {
    const paused = pauseToast(push([], 1, "plain", "Address copied"), 1, T0 + 1000);
    const again = push(paused, 2, "plain", "Address copied", T0 + 2000);
    expect(dueAt(one(again, 1))).toBeUndefined();
    expect(dueAt(one(resumeToast(again, 1, T0 + 9000), 1))).toBe(T0 + 9000 + 3000);
  });

  it("shows once, and its time starts again", () => {
    const list = push(
      push([], 1, "warning", "The quote changed."),
      2,
      "warning",
      "The quote changed.",
      T0 + 6000,
    );
    expect(ids(list)).toEqual([1]);
    expect(dueAt(one(list, 1))).toBe(T0 + 6000 + 8000);
  });

  it("the same words in another kind are another toast", () => {
    expect(ids(push(push([], 1, "warning", "Not sent."), 2, "error", "Not sent."))).toEqual([1, 2]);
  });

  it("a message that is already leaving is shown again as a new toast", () => {
    const leaving = leaveToast(push([], 1, "error", "Not sent."), 1);
    expect(ids(push(leaving, 2, "error", "Not sent.").filter((t) => !t.leaving))).toEqual([2]);
  });

  it("the second call's action replaces the first", () => {
    const first = () => undefined;
    const second = () => undefined;
    let list = pushToast(
      [],
      { id: 1, kind: "error", text: "Not sent.", action: { label: "Try again", run: first } },
      T0,
    );
    list = pushToast(
      list,
      { id: 2, kind: "error", text: "Not sent.", action: { label: "Try again", run: second } },
      T0,
    );
    expect(one(list, 1).action?.run).toBe(second);
  });
});

describe("at most three on screen", () => {
  it("the oldest plain toast makes room for a newer one", () => {
    let list: Toast[] = [];
    for (let id = 1; id <= 5; id++) list = push(list, id, "plain", `t${id}`);
    expect(list).toHaveLength(MAX_TOASTS);
    expect(ids(list)).toEqual([3, 4, 5]);
  });

  it("a plain toast leaves before a warning, and a warning before an error", () => {
    let list = push([], 1, "error", "e1");
    list = push(list, 2, "warning", "w1");
    list = push(list, 3, "plain", "p1");
    list = push(list, 4, "plain", "p2");
    expect(ids(list)).toEqual([1, 2, 4]);
    list = push(list, 5, "error", "e2");
    expect(ids(list)).toEqual([1, 2, 5]);
    list = push(list, 6, "error", "e3");
    expect(ids(list)).toEqual([1, 5, 6]);
  });

  it("a plain toast never pushes out an error: with three errors up it is not shown", () => {
    let list: Toast[] = [];
    for (let id = 1; id <= 3; id++) list = push(list, id, "error", `e${id}`);
    expect(ids(push(list, 4, "plain", "Address copied"))).toEqual([1, 2, 3]);
    expect(ids(push(list, 4, "warning", "The quote changed."))).toEqual([1, 2, 3]);
  });

  it("a fourth error pushes out the oldest error", () => {
    let list: Toast[] = [];
    for (let id = 1; id <= 4; id++) list = push(list, id, "error", `e${id}`);
    expect(ids(list)).toEqual([2, 3, 4]);
  });

  it("a toast that is leaving does not count", () => {
    let list: Toast[] = [];
    for (let id = 1; id <= 3; id++) list = push(list, id, "error", `e${id}`);
    list = push(leaveToast(list, 1), 4, "plain", "Address copied");
    expect(ids(list.filter((t) => !t.leaving))).toEqual([2, 3, 4]);
  });
});

describe("a toast's parts", () => {
  it("carries its one action", () => {
    const run = () => undefined;
    const list = pushToast(
      [],
      { id: 1, kind: "error", text: "Not sent.", action: { label: "Try again", run } },
      T0,
    );
    expect(one(list, 1).action).toEqual({ label: "Try again", run });
  });

  it("an error is announced as an alert, the rest as a status", () => {
    expect(roleOf("error")).toBe("alert");
    expect(roleOf("warning")).toBe("status");
    expect(roleOf("plain")).toBe("status");
  });

  it("leaves first and is removed after its exit", () => {
    const list = push(push([], 1, "plain", "a"), 2, "plain", "b");
    const leaving = leaveToast(list, 1);
    expect(one(leaving, 1).leaving).toBe(true);
    expect(one(leaving, 2).leaving).toBe(false);
    expect(ids(removeToast(leaving, 1))).toEqual([2]);
  });

  it("is dismissed by a swipe of 40 px", () => {
    expect(SWIPE_DISMISS_PX).toBe(40);
  });
});
