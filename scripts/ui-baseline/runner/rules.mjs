// The rules every screen must pass whatever it looks like. A screenshot can be approved; these cannot.
import { AxeBuilder } from "@axe-core/playwright";
import { styleOrder } from "./style-order.mjs";

// Storybook shows a story in a bare frame, so the rules about a whole document (title, language, landmarks) do not apply to it.
const DOCUMENT_RULES = ["document-title", "html-has-lang", "landmark-one-main", "page-has-heading-one", "region", "bypass"];

/** Starts recording what the page logs and requests. Call it before the page loads anything. */
export function watch(page) {
  const seen = new Map();
  const add = (rule, detail) => seen.set(`${rule}\n${detail}`, { rule, detail });
  const short = (text) => text.replace(/\s+/g, " ").trim().slice(0, 200);
  const where = (url) => url.split(/[?#]/)[0];
  page.on("pageerror", (error) => add("page-error", short(error.message)));
  page.on("console", (message) => {
    // A failed request logs this too, without the address: "failed-request" reports it with one.
    if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) add("console-error", short(message.text()));
  });
  page.on("requestfailed", (request) => {
    const reason = request.failure()?.errorText ?? "failed";
    // The page dropping its own request (a navigation, a cancelled prefetch) is not a failure.
    if (reason !== "net::ERR_ABORTED") add("failed-request", `${where(request.url())} (${reason})`);
  });
  page.on("response", (response) => {
    if (response.status() >= 400) add("failed-request", `${where(response.url())} (${response.status()})`);
  });
  return seen;
}

/** Runs in the page: every layout problem it can see, as {rule, detail}. */
function layout({ phone, tapTarget }) {
  const issues = [];
  const doc = document.documentElement;
  const vw = doc.clientWidth;
  const label = (el) => {
    const text = (el.innerText || el.textContent || el.getAttribute("aria-label") || "").trim().replace(/\s+/g, " ").slice(0, 28);
    const cls = typeof el.className === "string" ? el.className.trim().split(/\s+/).slice(0, 2).join(".") : "";
    return el.tagName.toLowerCase() + (cls ? `.${cls}` : "") + (text ? ` "${text}"` : "");
  };
  if (doc.scrollWidth > vw + 1) issues.push({ rule: "sideways-scroll", detail: `the page is ${doc.scrollWidth} px wide in a ${vw} px window` });

  // With a dialog open, only it is on top: the page behind it is not looked at.
  const root = document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]') ?? document.body;
  const shown = (el) => {
    const s = getComputedStyle(el);
    if (s.display === "none" || s.visibility === "hidden" || Number(s.opacity) === 0) return false;
    // The answer inside a closed <details> still has a box, but it is not drawn.
    if (!el.checkVisibility()) return false;
    const r = el.getBoundingClientRect();
    // A skip link waits off the page, or clipped to a pixel, until the keyboard reaches it.
    if (r.right <= 0 || r.bottom + scrollY <= 0 || r.width <= 1 || r.height <= 1) return false;
    return !el.closest('[aria-hidden="true"], dialog:not([open])');
  };
  const isTile = (el) => {
    const s = getComputedStyle(el);
    const border = ["Top", "Right", "Bottom", "Left"].some((side) => parseFloat(s[`border${side}Width`]) > 0 && s[`border${side}Style`] !== "none");
    const filled = s.backgroundColor !== "rgba(0, 0, 0, 0)" && s.backgroundColor !== "transparent";
    return (border || filled) && el !== document.body && el !== doc;
  };
  const scroller = (el) => /(auto|scroll)/.test(getComputedStyle(el).overflowX + getComputedStyle(el).overflowY);
  // A box that cuts off what leaves it (a cropped picture): nothing is drawn outside it.
  const crops = (el) => getComputedStyle(el).overflowX !== "visible" && getComputedStyle(el).overflowY !== "visible";
  // Stays put while the page scrolls under it.
  const pinned = (el) => {
    for (let a = el; a && a !== document.body; a = a.parentElement) if (/fixed|sticky/.test(getComputedStyle(a).position)) return true;
    return false;
  };

  for (const el of root.querySelectorAll("*")) {
    if (!shown(el) || el.closest("[data-layout-ok]")) continue;
    const s = getComputedStyle(el);
    const parent = el.parentElement;
    if (s.position !== "fixed" && parent && parent !== document.body && isTile(parent) && !crops(parent)) {
      const pr = parent.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const ps = getComputedStyle(parent);
      const slack = 1.5;
      const left = pr.left + (parseFloat(ps.borderLeftWidth) || 0) - slack;
      const right = pr.right - (parseFloat(ps.borderRightWidth) || 0) + slack;
      if (r.left < left || r.right > right || r.top < pr.top - slack || r.bottom > pr.bottom + slack) {
        issues.push({ rule: "past-its-box", detail: `${label(el)} in ${label(parent)}` });
      }
    }
    if (isTile(el) && !scroller(el) && !/ellipsis/.test(s.textOverflow) && !(s.webkitLineClamp && s.webkitLineClamp !== "none")) {
      if (s.overflowX === "visible" && el.scrollWidth > el.clientWidth + 1) {
        // scrollWidth also grows with a child's box (that is past-its-box) and with a pseudo-element: only real text counts.
        const edge = el.getBoundingClientRect().right + 1;
        const words = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let spills = false;
        for (let node = words.nextNode(); node && !spills; node = words.nextNode()) {
          if (!node.nodeValue.trim() || !shown(node.parentElement)) continue;
          const range = document.createRange();
          range.selectNodeContents(node);
          spills = [...range.getClientRects()].some((rect) => rect.right > edge);
        }
        if (spills) issues.push({ rule: "text-spills", detail: label(el) });
      }
    }
  }

  // Two pieces of text drawn over each other. A pinned bar over scrolled content is not an overlap.
  const texts = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.nodeValue.trim()) continue;
    const el = node.parentElement;
    if (!el || ["SCRIPT", "STYLE", "NOSCRIPT"].includes(el.tagName) || !shown(el) || el.closest("[data-layout-ok]")) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const fixed = pinned(el);
    for (const full of range.getClientRects()) {
      // Text an ancestor clips away (a line clamp, an ellipsis) is not on screen: only the visible part counts.
      let r = { left: full.left, right: full.right, top: full.top, bottom: full.bottom };
      for (let a = el; a && a !== document.body && r.right > r.left && r.bottom > r.top; a = a.parentElement) {
        const as = getComputedStyle(a);
        if (as.overflowX === "visible" && as.overflowY === "visible") continue;
        const ar = a.getBoundingClientRect();
        r = { left: Math.max(r.left, ar.left), right: Math.min(r.right, ar.right), top: Math.max(r.top, ar.top), bottom: Math.min(r.bottom, ar.bottom) };
      }
      // A text rectangle is the font's whole line, taller than the letters: the overlap that matters is the letters'.
      const trim = (r.bottom - r.top) * 0.18;
      if (r.right - r.left > 1 && r.bottom - r.top > 1) texts.push({ node, el, fixed, left: r.left, right: r.right, top: r.top + trim, bottom: r.bottom - trim });
    }
  }
  // Text that something opaque hides completely (a header under a full-screen panel) is not drawn, so it overlaps nothing.
  const opaque = (el) => {
    const s = getComputedStyle(el);
    const alpha = /^rgba?\(/.test(s.backgroundColor) ? Number(s.backgroundColor.split(/[,/]/)[3]?.replace(")", "") ?? 1) : 1;
    return s.backgroundImage !== "none" || (s.backgroundColor !== "transparent" && alpha > 0.9);
  };
  const covered = (t) => {
    if (t.covered !== undefined) return t.covered;
    t.el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    const range = document.createRange();
    range.selectNodeContents(t.node);
    const r = range.getBoundingClientRect();
    const y = (r.top + r.bottom) / 2;
    t.covered = [0.15, 0.5, 0.85].every((part) => {
      const stack = document.elementsFromPoint(r.left + r.width * part, y);
      const at = stack.findIndex((el) => el === t.el || el.contains(t.el) || t.el.contains(el));
      return at > 0 && stack.slice(0, at).some(opaque);
    });
    return t.covered;
  };
  const pairs = new Set();
  for (let i = 0; i < texts.length; i++) {
    for (let j = i + 1; j < texts.length; j++) {
      const a = texts[i];
      const b = texts[j];
      if (a.node === b.node || a.fixed !== b.fixed) continue;
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (w > 2 && h > 3 && !covered(a) && !covered(b)) pairs.add(`${label(a.el)} and ${label(b.el)}`);
    }
  }
  for (const pair of pairs) issues.push({ rule: "text-overlap", detail: pair });

  if (phone && tapTarget) {
    const controls = 'a[href], button, summary, select, textarea, input:not([type="hidden"]), [role="button"], [role="link"], [role="tab"], [role="switch"], [role="checkbox"], [role="radio"], [role="menuitem"]';
    for (const el of root.querySelectorAll(controls)) {
      if (!shown(el) || el.disabled || el.getAttribute("aria-disabled") === "true" || el.closest("[data-layout-ok]")) continue;
      // A link inside a sentence is as tall as its line: no size rule applies to it.
      if (el.tagName === "A" && getComputedStyle(el).display.startsWith("inline") && el.parentElement?.innerText.trim() !== el.innerText.trim()) continue;
      // A tap on a label reaches its control, so the control passes when it or one of its labels takes a big enough tap.
      const labels = [...(el.labels ?? [])];
      const mine = (hit) => Boolean(hit) && (el.contains(hit) || labels.some((l) => l.contains(hit)));
      const reach = tapTarget / 2 - 1;
      let wide = false;
      let tall = false;
      for (const target of [el, ...labels]) {
        let box = target.getBoundingClientRect();
        if (box.width < tapTarget - 0.5 || box.height < tapTarget - 0.5) {
          // What counts is the area that takes the tap, which padding or a pseudo-element can make larger than the drawn box:
          // a tap half the size away from the centre must still land on the control.
          target.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
          box = target.getBoundingClientRect();
        }
        const x = box.left + box.width / 2;
        const y = box.top + box.height / 2;
        wide = box.width >= tapTarget - 0.5 || (mine(document.elementFromPoint(x - reach, y)) && mine(document.elementFromPoint(x + reach, y)));
        tall = box.height >= tapTarget - 0.5 || (mine(document.elementFromPoint(x, y - reach)) && mine(document.elementFromPoint(x, y + reach)));
        if (wide && tall) break;
      }
      const box = el.getBoundingClientRect();
      if (!wide || !tall) {
        issues.push({ rule: "tap-target", detail: `${label(el)} takes taps on less than ${tapTarget}x${tapTarget} px (drawn ${Math.round(box.width)}x${Math.round(box.height)})` });
      }
    }
  }
  return issues;
}

/** Runs in the page: at the end of the page, nothing may sit under a bar pinned to the bottom of the window. */
function underBar() {
  window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
  const bar = [...document.body.querySelectorAll("*")].find((el) => {
    if (getComputedStyle(el).position !== "fixed") return false;
    const r = el.getBoundingClientRect();
    return r.height > 0 && r.height < innerHeight / 2 && r.width > innerWidth * 0.8 && r.bottom >= innerHeight - 1;
  });
  if (!bar) return [];
  const b = bar.getBoundingClientRect();
  const out = new Set();
  for (const el of document.body.querySelectorAll("a, button, p, h1, h2, h3, span, li, label, input")) {
    if (bar.contains(el) || el.closest("dialog, [data-layout-ok]") || !el.getClientRects().length) continue;
    const s = getComputedStyle(el);
    if (s.position === "fixed" || s.display === "none" || s.visibility === "hidden" || (!(el.innerText || "").trim() && el.tagName !== "INPUT")) continue;
    let pinned = false;
    for (let a = el; a && a !== document.body; a = a.parentElement) if (/fixed|sticky/.test(getComputedStyle(a).position)) pinned = true;
    const r = el.getBoundingClientRect();
    if (!pinned && r.width > 0 && r.height > 0 && r.bottom > b.top + 1 && r.top < b.bottom) {
      out.add((el.innerText || el.tagName).trim().replace(/\s+/g, " ").slice(0, 30));
    }
  }
  return [...out].map((text) => ({ rule: "under-pinned-bar", detail: `"${text}" is under the bar pinned to the bottom, at the end of the page` }));
}

/** Every rule the screen breaks, as [{rule, detail}], sorted. `seen` is what watch() recorded while it loaded. */
export async function inspect(page, { phone, story, tapTarget, seen }) {
  const issues = [...seen.values(), ...(await page.evaluate(layout, { phone, tapTarget })), ...(await page.evaluate(styleOrder))];
  const axe = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]);
  if (story) axe.disableRules(DOCUMENT_RULES);
  for (const violation of (await axe.analyze()).violations) {
    const first = violation.nodes[0];
    const more = violation.nodes.length > 1 ? ` and ${violation.nodes.length - 1} more` : "";
    issues.push({ rule: `axe/${violation.id}`, detail: `${violation.help}: ${[first.target].flat().join(" ")}${more}` });
  }
  issues.push(...(await page.evaluate(underBar)));
  const unique = new Map(issues.map((issue) => [`${issue.rule}\n${issue.detail}`, issue]));
  return [...unique.values()].sort((a, b) => (a.rule + a.detail).localeCompare(b.rule + b.detail));
}
