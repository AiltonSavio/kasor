/**
 * Runs in the page: where only the order of two stylesheets decides how something looks. Two rules from different files
 * that weigh the same and disagree are settled by the file that loads last, and a build may load them in another order
 * than the dev server does. The fix is a selector that weighs more: name the variant, `.empty > .btn.primary`.
 */
export async function styleOrder() {
  /** Where the bracket opened just before `from` closes: the index after it. */
  const closing = (s, from) => {
    let open = 1;
    let i = from;
    for (; open && i < s.length; i++) open += s[i] === "(" ? 1 : s[i] === ")" ? -1 : 0;
    return i;
  };
  const commas = (s) => {
    const out = [""];
    let open = 0;
    for (const c of s) {
      open += "([".includes(c) ? 1 : ")]".includes(c) ? -1 : 0;
      if (c === "," && !open) out.push("");
      else out[out.length - 1] += c;
    }
    return out.map((part) => part.trim());
  };
  // One number per selector: a million for an id, a thousand for a class, an attribute or a state, one for an element.
  const PARTS = [
    [/^#(?:\\.|[\w-])+/, 1e6],
    [/^(?:\.(?:\\.|[\w-])+|\[[^\]]*\]|:(?!:)[\w-]+)/, 1e3],
    [/^(?:::[\w-]+|[a-z][\w-]*)/i, 1],
  ];
  const weight = (s) => {
    let total = 0;
    for (let i = 0; i < s.length; ) {
      const rest = s.slice(i);
      const group = /^:(is|not|has|where)\(/.exec(rest);
      if (group) {
        const end = closing(s, i + group[0].length);
        if (group[1] !== "where") total += Math.max(...commas(s.slice(i + group[0].length, end - 1)).map(weight));
        i = end;
        continue;
      }
      const part = PARTS.map(([shape, worth]) => [shape.exec(rest)?.[0].length, worth]).find(([length]) => length);
      if (!part) {
        i++;
        continue;
      }
      total += part[1];
      i += part[0];
      // What a state or a pseudo-element takes in brackets, `:nth-child(2n)`, weighs nothing more.
      if (s[i] === "(") i = closing(s, i + 1);
    }
    return total;
  };

  // The dev server joins several files in one stylesheet and names each in a comment before it.
  const files = [];
  for (const [n, sheet] of [...document.styleSheets].entries()) {
    if (sheet.disabled) continue;
    const text = sheet.href ? await fetch(sheet.href).then((r) => r.text()) : (sheet.ownerNode?.textContent ?? "");
    const [own, ...named] = text.split(/\/\* \[project\]\/(\S+) \[[^\]]*\] \(css\) \*\//);
    if (own.trim()) files.push([sheet.href ? sheet.href.split(/[?#]/)[0].split("/").pop() : `<style> ${n + 1}`, own]);
    for (let i = 0; i < named.length; i += 2) files.push([named[i], named[i + 1]]);
  }

  // Every declaration that reaches an element or one of its pseudo-elements, by property.
  const reached = new Map();
  let order = 0;
  const visit = (rules, file) => {
    for (const rule of rules) {
      if (rule instanceof CSSMediaRule && !matchMedia(rule.conditionText).matches) continue;
      if (rule instanceof CSSSupportsRule && !CSS.supports(rule.conditionText)) continue;
      if (rule instanceof CSSMediaRule || rule instanceof CSSSupportsRule) visit(rule.cssRules, file);
      if (!(rule instanceof CSSStyleRule)) continue;
      order++;
      for (const selector of commas(rule.selectorText)) {
        const pseudo = /::[\w-]+(?:\([^)]*\))?$/.exec(selector)?.[0] ?? "";
        const element = selector.slice(0, selector.length - pseudo.length) || "*";
        const worth = weight(selector);
        for (const el of document.querySelectorAll(/[\s>+~]$/.test(element) ? `${element}*` : element)) {
          if (!reached.has(el)) reached.set(el, new Map());
          for (const property of rule.style) {
            if (!pseudo && el.style.getPropertyValue(property)) continue;
            const important = rule.style.getPropertyPriority(property) ? 1e9 : 0;
            const key = `${pseudo} ${property}`;
            const said = reached.get(el);
            if (!said.has(key)) said.set(key, []);
            said.get(key).push({ file, selector, property, order, worth: worth + important, value: rule.style.getPropertyValue(property) });
          }
        }
      }
    }
  };
  for (const [file, css] of files) {
    // Read apart from the page, so the page itself does not change.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    visit(sheet.cssRules, file);
  }

  const clashes = new Map();
  for (const [el, properties] of reached) {
    if (!el.checkVisibility()) continue;
    for (const said of properties.values()) {
      const top = Math.max(...said.map((d) => d.worth));
      // Within a file the later rule wins in any build, so each file has one answer.
      const answers = new Map(said.filter((d) => d.worth === top).map((d) => [d.file, d]));
      const [first, ...others] = [...answers.values()].sort((a, b) => a.file.localeCompare(b.file));
      for (const other of others) {
        if (other.value === first.value) continue;
        const pair = `${first.selector} (${first.file}) and ${other.selector} (${other.file})`;
        if (!clashes.has(pair)) clashes.set(pair, new Set());
        clashes.get(pair).add(first.property);
      }
    }
  }
  return [...clashes].map(([pair, properties]) => ({
    rule: "style-order",
    detail: `${pair} weigh the same and disagree on ${[...properties].sort().join(", ")}`,
  }));
}
