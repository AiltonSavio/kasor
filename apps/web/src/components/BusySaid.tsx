"use client";

import { useEffect, useRef } from "react";
import { BUSY_STATUS_ID } from "@/lib/busyStatus";

/**
 * Inside a busy Button: writes the button's words ("Selling your Card") to the page's status line, once per wording. A
 * button's own `aria-busy` is not read out, and a disabled button drops out of the reading order.
 */
export function BusySaid() {
  const mark = useRef<HTMLSpanElement>(null);
  const said = useRef<string>(undefined);
  useEffect(() => {
    const words = mark.current?.parentElement?.querySelector(".btn-busy")?.textContent?.trim();
    const line = document.getElementById(BUSY_STATUS_ID);
    if (!line || !words || words === said.current) return;
    said.current = words;
    line.textContent = words;
  });
  useEffect(
    () => () => {
      const line = document.getElementById(BUSY_STATUS_ID);
      if (line && line.textContent === said.current) line.textContent = "";
    },
    [],
  );
  return <span ref={mark} data-busy-said="" hidden />;
}
