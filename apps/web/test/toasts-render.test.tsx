// @vitest-environment happy-dom
import { act, type ReactNode, StrictMode, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Dialog } from "@/components/Dialog";
import { ToastOf, ToastProvider, useToast, useToastOf } from "@/components/Toasts";
import type { ToastAsk } from "@/lib/toasts";

let root: Root;
let host: HTMLDivElement;
let show: (ask: ToastAsk) => void;

function Caller() {
  show = useToast();
  return null;
}

const toasts = () => [...document.querySelectorAll<HTMLElement>(".toast:not(.leaving)")];
const say = (ask: ToastAsk) => act(() => void show(ask));
const press = (el: Element | null | undefined) =>
  act(() => el?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
const pointer = (el: Element, type: string, init: PointerEventInit = {}) =>
  act(() => el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, ...init })));

beforeEach(() => {
  vi.useFakeTimers();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root.render(
      <ToastProvider>
        <Caller />
      </ToastProvider>,
    ),
  );
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe("a toast on screen", () => {
  it("an error is an alert that names its kind in words, with a Dismiss button", () => {
    say({ kind: "error", text: "The sale was refused." });
    const [toast] = toasts();
    expect(toast?.getAttribute("role")).toBe("alert");
    expect(toast?.textContent).toBe("Error: The sale was refused.");
    expect(toast?.querySelector("svg.kind-mark")).not.toBeNull();
    expect(toast?.querySelector("button[aria-label='Dismiss']")).not.toBeNull();
  });

  it("a warning and a plain toast are statuses", () => {
    say({ kind: "warning", text: "The quote changed." });
    say({ kind: "plain", text: "Address copied" });
    expect(toasts().map((t) => [t.getAttribute("role"), t.textContent])).toEqual([
      ["status", "Address copied"],
      ["status", "Warning: The quote changed."],
    ]);
  });

  it("a plain toast goes after three seconds, a warning after eight, an error stays", () => {
    say({ kind: "plain", text: "Address copied" });
    say({ kind: "warning", text: "The quote changed." });
    say({ kind: "error", text: "The sale was refused." });
    act(() => void vi.advanceTimersByTime(3000));
    expect(toasts().map((t) => t.className)).toEqual(["toast error", "toast warning"]);
    act(() => void vi.advanceTimersByTime(5000));
    expect(toasts().map((t) => t.className)).toEqual(["toast error"]);
    act(() => void vi.advanceTimersByTime(600_000));
    expect(toasts()).toHaveLength(1);
  });

  it("the pointer over a toast holds its clock, and leaving gives back the time it had", () => {
    say({ kind: "plain", text: "Address copied" });
    act(() => void vi.advanceTimersByTime(2000));
    const [toast] = toasts();
    if (!toast) throw new Error("no toast");
    pointer(toast, "pointerenter", { bubbles: false });
    pointer(toast, "pointerover");
    act(() => void vi.advanceTimersByTime(60_000));
    expect(toasts()).toHaveLength(1);
    pointer(toast, "pointerleave", { bubbles: false });
    pointer(toast, "pointerout");
    act(() => void vi.advanceTimersByTime(999));
    expect(toasts()).toHaveLength(1);
    act(() => void vi.advanceTimersByTime(1));
    expect(toasts()).toHaveLength(0);
  });

  it("Dismiss takes an error away, and it is gone from the page after its exit", () => {
    say({ kind: "error", text: "The sale was refused." });
    press(toasts()[0]?.querySelector("button[aria-label='Dismiss']"));
    expect(toasts()).toHaveLength(0);
    act(() => void vi.advanceTimersByTime(150));
    expect(document.querySelector(".toast")).toBeNull();
  });

  it("Escape takes the newest toast away, one press each", () => {
    say({ kind: "error", text: "First." });
    say({ kind: "error", text: "Second." });
    const pressEscape = () => {
      const e = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      act(() => void document.body.dispatchEvent(e));
      return e;
    };
    expect(pressEscape().defaultPrevented).toBe(true);
    expect(toasts().map((t) => t.textContent)).toEqual(["Error: First."]);
    pressEscape();
    expect(toasts()).toHaveLength(0);
    expect(pressEscape().defaultPrevented).toBe(false);
  });

  it("Escape leaves a plain toast alone, so an open sheet still gets the key", () => {
    say({ kind: "plain", text: "Address copied" });
    const e = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => void document.body.dispatchEvent(e));
    expect(e.defaultPrevented).toBe(false);
    expect(toasts()).toHaveLength(1);
  });

  it("the clock stays held while the focus is inside, though the pointer came and went", () => {
    say({ kind: "warning", text: "The quote changed." });
    const [toast] = toasts();
    const dismissButton = toast?.querySelector("button");
    if (!toast || !dismissButton) throw new Error("no toast");
    act(() => dismissButton.focus());
    pointer(toast, "pointerenter", { bubbles: false });
    pointer(toast, "pointerover");
    pointer(toast, "pointerleave", { bubbles: false });
    pointer(toast, "pointerout");
    act(() => void vi.advanceTimersByTime(60_000));
    expect(toasts()).toHaveLength(1);
    act(() => dismissButton.blur());
    act(() => void vi.advanceTimersByTime(8000));
    expect(toasts()).toHaveLength(0);
  });

  it("its action runs once and takes the toast away", () => {
    const run = vi.fn();
    say({ kind: "error", text: "Not sent.", action: { label: "Try again", run } });
    const action = [...(toasts()[0]?.querySelectorAll("button") ?? [])].find(
      (b) => b.textContent === "Try again",
    );
    press(action);
    expect(run).toHaveBeenCalledTimes(1);
    expect(toasts()).toHaveLength(0);
  });

  it("a swipe up or sideways of 40 px takes it away; a shorter one does not", () => {
    say({ kind: "error", text: "Not sent." });
    const swipe = (to: { clientX: number; clientY: number }) => {
      const toast = toasts()[0];
      if (!toast) throw new Error("no toast");
      pointer(toast, "pointerdown", { clientX: 100, clientY: 100 });
      pointer(toast, "pointermove", to);
      pointer(toast, "pointerup", to);
    };
    swipe({ clientX: 100, clientY: 70 });
    swipe({ clientX: 100, clientY: 200 });
    expect(toasts()).toHaveLength(1);
    swipe({ clientX: 100, clientY: 60 });
    expect(toasts()).toHaveLength(0);
    say({ kind: "error", text: "Not sent again." });
    swipe({ clientX: 145, clientY: 100 });
    expect(toasts()).toHaveLength(0);
  });

  it("the same message twice is one toast", () => {
    say({ kind: "error", text: "Not sent." });
    say({ kind: "error", text: "Not sent." });
    expect(toasts()).toHaveLength(1);
  });

  it("lives inside the open modal dialog, which makes everything outside it inert", () => {
    const dialog = document.createElement("dialog");
    document.body.append(dialog);
    dialog.showModal();
    const modal = vi.spyOn(dialog, "matches").mockImplementation((q) => q === ":modal");
    say({ kind: "error", text: "Not sent." });
    expect(toasts()[0]?.closest("dialog")).toBe(dialog);
    modal.mockRestore();
    dialog.remove();
  });
});

let set: (words: string | undefined) => void;
function Holder({ kind }: { kind?: "error" | "warning" }) {
  const [words, setWords] = useState<string>();
  set = setWords;
  useToastOf(words, kind);
  return null;
}

const Both = ({ first, second }: { first: boolean; second: boolean }) => (
  <>
    {first ? <ToastOf words="We could not read your balance." /> : null}
    {second ? <ToastOf words="We could not read your balance." /> : null}
  </>
);

const Sheet = ({ open }: { open: boolean }) => (
  <Dialog open={open} title="Account" onClose={() => {}}>
    <ToastOf words="Starter funds were refused." />
  </Dialog>
);

const Stale = ({ retry }: { retry: () => void }) => (
  <ToastOf kind="warning" words="Showing saved token details." action={{ label: "Try again", run: retry }} />
);

describe("where the toasts sit", () => {
  const header = document.createElement("header");
  header.className = "site-header";
  const headerEndsAt = (bottom: number) => {
    header.getBoundingClientRect = () => ({ bottom }) as DOMRect;
  };
  const under = () =>
    document.querySelector<HTMLElement>(".toasts")?.style.getPropertyValue("--toasts-under");

  beforeEach(() => document.body.prepend(header));
  afterEach(() => header.remove());

  it("just under the header while it shows", () => {
    headerEndsAt(64);
    say({ kind: "error", text: "The sale was refused." });
    expect(under()).toBe("64px");
  });

  it("at the top of the window once the header has scrolled away, and back under it when it returns", () => {
    headerEndsAt(64);
    say({ kind: "error", text: "The sale was refused." });
    headerEndsAt(-800);
    act(() => void window.dispatchEvent(new Event("scroll")));
    expect(under()).toBe("0px");
    headerEndsAt(30);
    act(() => void window.dispatchEvent(new Event("scroll")));
    expect(under()).toBe("30px");
  });

  it("at the top of the window on a screen with no header", () => {
    header.remove();
    say({ kind: "error", text: "The sale was refused." });
    expect(under()).toBe("0px");
  });
});

const mount = (node: ReactNode = <Holder />) => act(() => root.render(<ToastProvider>{node}</ToastProvider>));

describe("words a component holds", () => {
  it("are a toast while held, replaced when they change and gone when they clear", () => {
    mount();
    expect(toasts()).toHaveLength(0);
    act(() => set("The sale was refused."));
    expect(toasts().map((t) => t.textContent)).toEqual(["Error: The sale was refused."]);
    act(() => set("The sale expired."));
    expect(toasts().map((t) => t.textContent)).toEqual(["Error: The sale expired."]);
    act(() => set(undefined));
    expect(toasts()).toHaveLength(0);
  });

  it("go with the component that held them", () => {
    mount();
    act(() => set("The sale was refused."));
    mount(null);
    expect(toasts()).toHaveLength(0);
  });

  it("stay as long as they are held, even a warning", () => {
    mount(<Holder kind="warning" />);
    act(() => set("Your payment is still being checked."));
    act(() => void vi.advanceTimersByTime(600_000));
    expect(toasts().map((t) => t.textContent)).toEqual(["Warning: Your payment is still being checked."]);
  });

  it("two components holding the same words share one toast, which stays until both let go", () => {
    mount(<Both first second />);
    expect(toasts()).toHaveLength(1);
    mount(<Both first={false} second />);
    expect(toasts()).toHaveLength(1);
    mount(<Both first={false} second={false} />);
    expect(toasts()).toHaveLength(0);
  });

  it("can carry one action, and a press runs the newest one the component gave", () => {
    const first = vi.fn();
    const newest = vi.fn();
    mount(<Stale retry={first} />);
    mount(<Stale retry={newest} />);
    expect(toasts().map((t) => t.textContent)).toEqual(["Warning: Showing saved token details.Try again"]);
    press(toasts()[0]?.querySelector(".toast-action"));
    expect(first).not.toHaveBeenCalled();
    expect(newest).toHaveBeenCalledTimes(1);
  });

  it("a dialog that is closed says nothing, though it stays mounted", () => {
    mount(<Sheet open />);
    expect(toasts()).toHaveLength(1);
    mount(<Sheet open={false} />);
    expect(toasts()).toHaveLength(0);
  });
});

describe("when the page that showed them is gone", () => {
  it("held words leave no timer running", () => {
    mount();
    act(() => set("The sale was refused."));
    act(() => root.unmount());
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a toast dismissed by hand leaves no timer running", () => {
    say({ kind: "error", text: "The sale was refused." });
    press(toasts()[0]?.querySelector("button[aria-label='Dismiss']"));
    act(() => root.unmount());
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a provider React mounts twice in development still takes a dismissed toast away", () => {
    act(() =>
      root.render(
        <StrictMode>
          <ToastProvider>
            <Caller />
          </ToastProvider>
        </StrictMode>,
      ),
    );
    say({ kind: "error", text: "The sale was refused." });
    press(toasts()[0]?.querySelector("button[aria-label='Dismiss']"));
    act(() => void vi.advanceTimersByTime(150));
    expect(document.querySelector(".toast")).toBeNull();
  });
});
