"use client";

import { type CSSProperties, useId, useState } from "react";
import { type CodeLine, highlight } from "@/lib/developers/highlight";
import { Button } from "../Button";
import { CopyButton } from "./CopyButton";

/**
 * A block of code with its own Copy. Each line wraps under its own indent on a narrow screen instead of running off it.
 * `foldFrom` starts a folded block at the line it begins, with "Show all lines" for the lines above; `plain` leaves a
 * line of prose uncoloured. Copy always takes the whole code.
 */
export function CodeBlock({
  code,
  foldFrom,
  plain = false,
}: {
  code: string;
  foldFrom?: string;
  plain?: boolean;
}) {
  const [open, setOpen] = useState(foldFrom === undefined);
  const id = useId();
  const lines: CodeLine[] = plain
    ? [{ indent: 0, tokens: [{ kind: "plain", text: code }] }]
    : highlight(code);
  const shownFrom =
    foldFrom === undefined
      ? 0
      : Math.max(
          0,
          code.split("\n").findIndex((l) => l.trimStart().startsWith(foldFrom)),
        );
  return (
    <div className={plain ? "dev-block dev-block-plain" : "dev-block"}>
      <pre id={id}>
        <code>
          {lines.map((line, i) => (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: a line's place is its identity in fixed code
              key={i}
              className="dev-line"
              hidden={!open && i < shownFrom}
              style={{ "--indent": line.indent } as CSSProperties}
            >
              <span className="dev-indent">{" ".repeat(line.indent)}</span>
              {line.tokens.map((token, j) =>
                token.kind === "plain" ? (
                  token.text
                ) : (
                  // biome-ignore lint/suspicious/noArrayIndexKey: as above
                  <span key={j} className={`tk-${token.kind}`}>
                    {token.text}
                  </span>
                ),
              )}
              {i < lines.length - 1 ? "\n" : null}
            </span>
          ))}
        </code>
      </pre>
      <div className="dev-block-copy">
        <CopyButton text={code} label="Copy" />
      </div>
      {foldFrom === undefined ? null : (
        <div className="dev-block-foot">
          <Button
            variant="quiet"
            size="small"
            aria-expanded={open}
            aria-controls={id}
            onClick={() => setOpen(!open)}
          >
            {open ? "Show fewer lines" : "Show all lines"}
          </Button>
        </div>
      )}
    </div>
  );
}
