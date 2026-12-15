import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = new URL("../src/", import.meta.url).pathname;
const css = readFileSync(join(root, "app/globals.css"), "utf8");
const family = /\/\* button-family:start \*\/[\s\S]*?\/\* button-family:end \*\//;
const outside = css.replace(family, "");

const BUTTONISH =
  /(^|[\s,>+~(:])\.(btn|btn-[\w-]+|[\w-]+-btn|button|pill|chip|seg-c|segmented-c|quick-pick|outcome-btn|answer-key|market-chip|dialog-x|back-arrow|info-btn|story-x|story-back|card-lightbox-close)(?![\w-])/;

const rules = [...outside.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
  selector: (m[1] ?? "").split("*/").pop()?.trim() ?? "",
  body: m[2] ?? "",
}));

const USE =
  "Draw it with <Button> from components/Button.tsx (a variant and a size), not with a class of its own.";

function openingTags(text: string, tags: string[]): { tag: string; attrs: string }[] {
  const found: { tag: string; attrs: string }[] = [];
  const start = new RegExp(`<(${tags.join("|")})(?=[\\s/>])`, "g");
  for (const m of text.matchAll(start)) {
    let depth = 0;
    let quote = "";
    let i = (m.index ?? 0) + m[0].length;
    const from = i;
    for (; i < text.length; i++) {
      const c = text[i] as string;
      if (quote) {
        if (c === quote && text[i - 1] !== "\\") quote = "";
      } else if (c === '"' || c === "'" || c === "`") quote = c;
      else if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0 && text[i - 1] !== "=") break;
    }
    found.push({ tag: m[1] ?? "", attrs: text.slice(from, i) });
  }
  return found;
}

function classNames(attrs: string): string[] {
  const at = attrs.search(/\bclassName=/);
  if (at < 0) return [];
  const rest = attrs.slice(at + "className=".length);
  const value = rest.startsWith("{")
    ? rest.slice(0, rest.search(/\}(\s|$)/) + 1 || undefined)
    : (rest.match(/^"[^"]*"/)?.[0] ?? "");
  const literals = value.replace(/\$\{[^}]*\}/g, " ").match(/"[^"]*"|'[^']*'|`[^`]*`/g) ?? [];
  return literals.flatMap((l) => l.match(/[a-z][\w-]*/gi) ?? []);
}

const ELEMENTS = ["button", "a", "Link", "Button"];
const allTsx = tsxFiles(root);
const clickable = new Set(
  allTsx.flatMap((f) => openingTags(readFileSync(f, "utf8"), ELEMENTS).flatMap((t) => classNames(t.attrs))),
);

function subjects(selector: string): { classes: string[]; element: string }[] {
  return selector
    .split(",")
    .map((sel) => sel.replace(/:(is|where|not|has)\([^)]*\)/g, "").trim())
    .filter(Boolean)
    .map((sel) => {
      const last = sel.split(/[\s>+~]+/).pop() ?? "";
      return {
        classes: [...last.matchAll(/\.([\w-]+)/g)].map((c) => c[1] ?? ""),
        element: last.match(/^[a-z]+/)?.[0] ?? "",
      };
    });
}

const GRADIENT = /-gradient\(/;

const gradientButtons = rules
  .filter((r) => GRADIENT.test(r.body))
  .filter((r) =>
    subjects(r.selector).some((s) => s.element === "button" || s.classes.some((c) => clickable.has(c))),
  );

describe("one button family (ticket 48)", () => {
  it("has the family's block in globals.css", () => {
    expect(css).toMatch(family);
  });

  it("no button class outside the component has a gradient fill", () => {
    const bad = rules.filter(
      (r) => BUTTONISH.test(r.selector) && /background(-image)?:[^;]*linear-gradient\(/.test(r.body),
    );
    expect(
      bad.map((r) => r.selector),
      `A button with a linear-gradient. ${USE}`,
    ).toEqual([]);
  });

  it("no class used by a <button> or a link, and not the button element, paints a gradient", () => {
    expect(
      gradientButtons.map((r) => r.selector),
      `A gradient on a tappable thing. ${USE}`,
    ).toEqual([]);
  });

  it("no button class outside the component is a pill or a circle", () => {
    const bad = rules.filter(
      (r) =>
        BUTTONISH.test(r.selector) && /border-radius:\s*(999px|9999px|50%|var\(--radius-pill\))/.test(r.body),
    );
    expect(
      bad.map((r) => r.selector),
      `A button with a 999px or 50% radius. ${USE}`,
    ).toEqual([]);
  });

  it("the family itself has no pill and no shadow", () => {
    const block = css.match(family)?.[0] ?? "";
    expect(block).not.toMatch(/box-shadow|radius-pill|999px|border-radius:\s*50%/);
  });

  it("the family's one gradient is the light sweep's foil (ticket 101); every other button is flat", () => {
    const block = css.match(family)?.[0] ?? "";
    const painted = [...block.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter((m) => GRADIENT.test(m[2] ?? ""))
      .map((m) => (m[1] ?? "").split("*/").pop()?.trim());
    expect(painted, "A gradient on a button: buttons are flat, only <Button sweep> shimmers").toEqual([
      ".btn.primary.sweep::before",
    ]);
  });
});

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return tsxFiles(path);
    return path.endsWith(".tsx") ? [path] : [];
  });
}

const LEGACY = new Set(["btn", "btn-quiet", "btn-long", "btn-short", "link-btn", "pill", "chip"]);

describe("no screen writes a button class by hand", () => {
  it.each(tsxFiles(root).filter((f) => !f.endsWith("components/Button.tsx")))("%s", (file) => {
    const text = readFileSync(file, "utf8");
    const used = [...text.matchAll(/class(?:Name)?=(?:"([^"]*)"|\{([^}]*)\})/g)]
      .filter((m) => !(m[2] ?? "").includes("buttonClass("))
      .flatMap((m) => (m[1] ?? m[2] ?? "").split(/[^\w-]+/))
      .filter((t) => LEGACY.has(t));
    expect(used, `A hand-written button class. ${USE}`).toEqual([]);
  });
});

const RAW_BUTTONS: Record<string, { count: number; reason: string }> = {
  "app/dev/rip3d/page.tsx (no class)": {
    count: 2,
    reason: "a dev-only tuning page, unstyled controls nobody ships",
  },
  "components/AccountHead.tsx dialog-x": {
    count: 1,
    reason: "the copy-address icon in the modal's head, icon-only like the close cross",
  },
  "components/PackFilterEmpty.tsx filter-empty-choice": {
    count: 1,
    reason:
      "a filter card holding the Pack's pouch, franchise and price, like a row, not a button of the family",
  },
  "components/checkout/CheckoutView.tsx checkout-close": {
    count: 1,
    reason: "the checkout window's icon-only close cross, in the app's colours",
  },
  "components/developers/CheckoutDemo.tsx demo-button": {
    count: 1,
    reason: "the demo app stands for another app, so its button is in that app's own look, not Kasor's",
  },
  "components/AccountMenu.tsx menu-item": {
    count: 3,
    reason: "rows of the wallet menu, a list entry and not a button",
  },
  "components/CardZoom.tsx card-zoom-hit": {
    count: 1,
    reason: "an invisible hit area laid over the Card image",
  },
  "components/CardLightbox.tsx card-lightbox-close": {
    count: 1,
    reason: "the lightbox's icon-only close cross",
  },
  "components/PackOrPumpScreen.tsx pop-row": {
    count: 1,
    reason:
      "a row of Pack or Pump's ledger, drawn as a table row, that toggles which band's coins are shown under it",
  },
  "components/TokenPaySheet.tsx tp-row": {
    count: 1,
    reason: "a token choice drawn as a list row with its value and verdict",
  },
  "components/ConnectDialog.tsx wallet-row": {
    count: 1,
    reason: "a wallet choice drawn as a list row with its logo",
  },
  "components/CurrencyPicker.tsx currency-field": {
    count: 1,
    reason: "a form field that opens the currency list, drawn like the inputs beside it",
  },
  "components/CurrencyPicker.tsx currency-row": {
    count: 1,
    reason: "a currency choice drawn as a list row with its flag",
  },
  "components/PreviewConnect.tsx wallet-row": {
    count: 1,
    reason: "the wallet preview's wallet choice, the same list row with its logo as the connect dialog's",
  },
  "components/CardGrid.tsx link": {
    count: 1,
    reason: "a line of words that reads as a link inside a sentence",
  },
  "components/SiteFooter.tsx link": {
    count: 1,
    reason:
      "a How it works story in the footer's list of links: it opens a story, and reads as the links beside it",
  },
  "components/Dialog.tsx dialog-x": { count: 1, reason: "the dialog's icon-only close cross" },
  "components/PackTabs.tsx tab": { count: 1, reason: "a tab of a tablist, underlined text and not a box" },
  "components/Segmented.tsx seg-c": {
    count: 1,
    reason: "a segment of a group whose one indicator slides between choices",
  },
  "components/PredictionPanel.tsx predict-row": {
    count: 1,
    reason: "an event row of a list, with its own layout",
  },
  "components/PredictionPanel.tsx outcome-btn": {
    count: 1,
    reason: "an outcome key of a bet, coloured by its tone",
  },
  "components/SplitPanel.tsx split-answer": {
    count: 1,
    reason: "an answer key of a Pack Split, its price and odds in columns, like a bet's outcome key",
  },
  "components/PayWith.tsx split-pay-source": {
    count: 2,
    reason:
      "a way to pay for a Pack Split seat or a bet: the wallet with its balance, or a Card tile with its picture and limit",
  },
  "components/SplitPage.tsx (no class)": {
    count: 1,
    reason:
      "a free seat circling a Pack Split's pack: a tile with its answer and price, pressed whole to take or invite",
  },
  "components/Receipt.tsx rcpt-name": {
    count: 1,
    reason: "a name in the receipt that opens to its full text; looks like text",
  },
  "components/TicketSkeleton.tsx back-arrow": {
    count: 1,
    reason: "the ticket's icon-only back arrow, disabled while it loads",
  },
  "components/TradeTicket.tsx back-arrow": { count: 1, reason: "the ticket's icon-only back arrow" },
  "components/PmMarkets.tsx back-arrow": {
    count: 1,
    reason: "the chosen market's icon-only back arrow, as the market's screen draws it",
  },
  "components/MarketCard.tsx mk-open": {
    count: 1,
    reason: "the market card's face: picture, title and time, chosen in place in the trade ticket",
  },
  "components/SeatTicket.tsx back-arrow": { count: 1, reason: "the seat ticket's icon-only back arrow" },
  "components/TradeTicket.tsx market-chip": {
    count: 1,
    reason: "a chip of a group whose one ring slides between choices",
  },
  "components/RipAgainPanel.tsx rip-pack": {
    count: 1,
    reason: "a pack's tile, its picture, name and what the wallet adds, picked in place on Rip again",
  },
  "components/GuideDialog.tsx story-x": { count: 1, reason: "the guide's icon-only close cross" },
  "components/GuideOverview.tsx guide-choice": {
    count: 1,
    reason: "a story of How it works' overview, drawn as a list row with its art",
  },
  "components/DevnetStrip.tsx link": {
    count: 1,
    reason: "a line of words that reads as a link in the footer",
  },
  "components/Info.tsx info-btn": { count: 1, reason: "the small round info mark beside a label" },
  "components/PackCarousel.tsx dot": { count: 1, reason: "a position dot of the carousel" },
};

describe("no raw <button> outside the named list", () => {
  const seen = new Map<string, number>();
  for (const file of allTsx.filter((f) => !f.endsWith("components/Button.tsx"))) {
    for (const t of openingTags(readFileSync(file, "utf8"), ["button"])) {
      const key = `${file.slice(root.length)} ${classNames(t.attrs)[0] ?? "(no class)"}`;
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
  }

  it("every raw <button> is on the list, with a reason it is not a Button", () => {
    const unlisted = [...seen].filter(([key, n]) => n > (RAW_BUTTONS[key]?.count ?? 0)).map(([key]) => key);
    expect(
      unlisted,
      "A raw <button>. Use <Button> from components/Button.tsx, or, when it is not a button (a tab, a row, an icon-only close), " +
        "add it to RAW_BUTTONS with a one-line reason.",
    ).toEqual([]);
  });

  it("every entry on the list is still there", () => {
    const stale = Object.entries(RAW_BUTTONS)
      .filter(([key, { count }]) => seen.get(key) !== count)
      .map(([key]) => key);
    expect(stale, "An entry of RAW_BUTTONS that no longer matches the code: remove or fix it.").toEqual([]);
  });
});

describe("one busy state (ticket 255)", () => {
  const others = allTsx.filter((f) => !/components\/(Button|BusySaid)\.tsx$/.test(f));
  const BUSY =
    'A busy button is <Button pending pendingLabel="Selling your Card">: it draws the ring, centres it with the label and tells a screen reader.';

  it("no screen draws a spinner inside a button by hand", () => {
    const HAND = /spinner|btn-ring|btn-busy|<svg[^>]*class(Name)?="[^"]*(spin|ring|load)/i;
    const bad = others.flatMap((file) => {
      const text = readFileSync(file, "utf8");
      const bodies = text.match(/<(Button|button)\b[\s\S]*?<\/\1>/g) ?? [];
      return bodies.filter((b) => HAND.test(b)).map(() => file.slice(root.length));
    });
    expect(bad, `A hand-made spinner in a button. ${BUSY}`).toEqual([]);
  });

  it("no screen marks a Button busy by hand or reaches for the ring's classes", () => {
    const bad = others.flatMap((file) => {
      const text = readFileSync(file, "utf8");
      const marked = openingTags(text, ["Button"]).some((t) => /\baria-busy\b/.test(t.attrs));
      return marked || /btn-ring|btn-busy|btn-spin/.test(text) ? [file.slice(root.length)] : [];
    });
    expect(bad, `aria-busy or the ring's class on a Button outside the component. ${BUSY}`).toEqual([]);
  });

  it("the ring and its turn are styled in the family's block alone", () => {
    expect(outside).not.toMatch(/btn-ring|btn-busy|btn-spin|btn-spinner/);
    const turning = rules.filter(
      (r) =>
        /animation(-name)?:[^;]*(spin|rotate)/.test(r.body) &&
        subjects(r.selector).some(
          (s) => s.element === "button" || s.classes.some((c) => BUTTONISH.test(`.${c}`)),
        ),
    );
    expect(
      turning.map((r) => r.selector),
      `A turning thing styled as a button. ${BUSY}`,
    ).toEqual([]);
  });

  it("busy is not the disabled look: the fill and ink stay, gold goes muted, and reduced motion holds the ring still", () => {
    const block = css.match(family)?.[0] ?? "";
    expect(block).toMatch(/\.btn:disabled:not\(\[aria-busy="true"\]\) \{[^}]*--btn-fill-disabled/);
    expect(block).toMatch(/\.btn\.primary\[aria-busy="true"\] \{\s*background: color-mix\(/);
    expect(block).toMatch(/\.btn\[aria-busy="true"\] \{[^}]*justify-content: center/);
    expect(block).toMatch(/prefers-reduced-motion: reduce\) \{\s*\.btn-ring \{\s*animation: none/);
  });
});

describe("Keep and the USDC line answer the pointer alike", () => {
  const PAIR = /\.owned-(keep|sell-usdc)(?![\w-])/;
  const named = rules.filter((r) => PAIR.test(r.selector));

  it("their 44 px target and their place come from one rule naming both", () => {
    const shared = named.filter((r) => /min-height|justify-self|width|padding/.test(r.body));
    expect(shared.map((r) => r.selector)).toEqual([".btn.text:is(.owned-sell-usdc, .owned-keep)"]);
    expect(shared[0]?.body).toMatch(/min-height:\s*44px/);
  });

  it("neither has a hover, focus or pressed rule, or a fill, of its own", () => {
    const own = named.filter(
      (r) =>
        /:(hover|active|focus)/.test(r.selector) ||
        /background|--btn-fill|outline|box-shadow|border/.test(r.body),
    );
    expect(own.map((r) => r.selector)).toEqual([]);
  });
});

describe("hover and a steady Profit (ticket 150)", () => {
  it("the primary button's hover shows more than the shared 10% tint", () => {
    expect(css).toMatch(/\.btn\.primary:hover:not\(:disabled, :active\)\s*\{[^}]*box-shadow/);
  });

  it("the big value keeps one fixed height and tabular figures, and the roll cell does not change the line height", () => {
    expect(css).toMatch(/\.big-value\s*\{[^}]*height: 1\.05em[^}]*font-variant-numeric: tabular-nums/);
    expect(css).toMatch(/\.roll-cell\s*\{[^}]*line-height: inherit/);
  });
});
