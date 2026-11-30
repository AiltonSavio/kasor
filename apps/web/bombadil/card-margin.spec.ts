import { always } from "@antithesishq/bombadil";
import { actions, extract, registerCustomAction, weighted } from "@antithesishq/bombadil/browser";
import {
  clicks,
  inputs,
  navigation,
  scroll,
  waitOnce,
} from "@antithesishq/bombadil/browser/defaults/actions";
import { noResourceLeak } from "@antithesishq/bombadil/browser/extras/resources";

export * from "@antithesishq/bombadil/browser/defaults/properties";

const serverErrors = extract(({ window }) =>
  (window.performance.getEntriesByType("resource") as PerformanceResourceTiming[])
    .filter((entry) => entry.responseStatus >= 500)
    .map((entry) => [entry.responseStatus, entry.name]),
);
export const noFailedResources = always(() => serverErrors.current.length === 0);

const dialogIssues = extract(({ document, window }) => {
  const issues: string[] = [];
  if (document.documentElement.scrollWidth > window.innerWidth + 1)
    issues.push("page exceeds viewport width");
  for (const dialog of document.querySelectorAll<HTMLDialogElement>("dialog[open]")) {
    const label = dialog.getAttribute("aria-label") ?? "";
    const rect = dialog.getBoundingClientRect();
    if (!label || !dialog.matches(":modal")) issues.push(`${label}: missing modal or label`);
    // A phone sheet slides up from below the viewport on entry.
    const entering = dialog
      .getAnimations()
      .some(
        (animation) =>
          animation instanceof CSSTransition &&
          animation.transitionProperty === "transform" &&
          animation.playState === "running",
      );
    if (
      !entering &&
      (rect.left < -1 ||
        rect.top < -1 ||
        rect.right > window.innerWidth + 1 ||
        rect.bottom > window.innerHeight + 1)
    )
      issues.push(`${label}: outside viewport`);
    if (window.getComputedStyle(document.documentElement).overflow !== "hidden")
      issues.push(`${label}: background scrolls`);
    const body = dialog.querySelector<HTMLElement>(".dialog-body");
    if (
      body &&
      (body.scrollWidth > body.clientWidth + 1 ||
        (body.scrollHeight > body.clientHeight + 1 &&
          !/auto|scroll/.test(window.getComputedStyle(body).overflowY)))
    )
      issues.push(`${label}: overflowing content`);
  }
  return issues;
});
export const dialogsFit = always(() => dialogIssues.current.length === 0);

const displayed = extract(({ document }) => {
  // biome-ignore lint/performance/useDomNodeTextContent: Only rendered text counts, including CSS visibility.
  const text = document.body?.innerText ?? "";
  return {
    invalidValue: text.match(/\b(?:NaN|undefined)\b/)?.[0] ?? null,
    applicationError: /Application error: a (client|server)-side exception/i.test(text),
  };
});
export const validDisplayedValues = always(() => displayed.current.invalidValue === null);

const errorBoundary = extract(({ document }) =>
  Boolean(document.querySelector("nextjs-portal")?.shadowRoot?.querySelector("[data-nextjs-dialog-overlay]")),
);
export const noNextErrorBoundary = always(
  () => !errorBoundary.current && !displayed.current.applicationError,
);

// CDP includes detached nodes awaiting GC. Allow short bursts from mounting a Next route.
export const boundedNodes = noResourceLeak({ metric: "dom_nodes", growthLimit: 6000, windowMillis: 10000 });
export const boundedListeners = noResourceLeak({
  metric: "js_event_listeners",
  growthLimit: 3000,
  windowMillis: 10000,
});

const screen = extract(({ document, window }) => ({
  path: window.location.pathname,
  width: window.innerWidth,
  dialog: document.querySelector("dialog[open]")?.getAttribute("aria-label") ?? null,
  account: Boolean(document.querySelector(".btn.chip[aria-label^='Account ']")),
  connect: Boolean(document.querySelector(".topbar .btn.chip:not(.header-cards, [aria-label])")),
}));

const openConnect = registerCustomAction("openConnect", async (document) => {
  document.querySelector<HTMLButtonElement>(".topbar .btn.chip:not(.header-cards, [aria-label])")?.click();
});
const tryDemo = registerCustomAction("tryDemoWallet", async (document) => {
  document.querySelector<HTMLButtonElement>("dialog[open] .connect-foot button:not(:disabled)")?.click();
});
const account = registerCustomAction("openAccount", async (document) => {
  document.querySelector<HTMLButtonElement>(".btn.chip[aria-label^='Account ']")?.click();
});

const canvasBounds = extract(({ document }) => {
  const rect = document.querySelector(".rip3d canvas")?.getBoundingClientRect();
  return rect ? { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom } : null;
});
const uiClicks = clicks.filter((action) => {
  if (typeof action === "string" || !("Click" in action)) return true;
  const rect = canvasBounds.current;
  const { x, y } = action.Click.point;
  return (
    !rect ||
    typeof x !== "number" ||
    typeof y !== "number" ||
    x < rect.left ||
    x > rect.right ||
    y < rect.top ||
    y > rect.bottom
  );
});

export const explore = weighted([
  [100, actions(() => (screen.current.connect && !screen.current.dialog ? [openConnect()] : []))],
  [250, actions(() => (screen.current.dialog === "Connect wallet" ? [tryDemo()] : []))],
  [15, actions(() => (screen.current.account && !screen.current.dialog ? [account()] : []))],
  [
    2,
    actions(() => [
      {
        SetViewport: screen.current.width > 600 ? { width: 390, height: 844 } : { width: 1024, height: 768 },
      },
    ]),
  ],
  [100, uiClicks],
  [100, inputs],
  [50, scroll],
  [10, navigation],
  [1, waitOnce],
]);
