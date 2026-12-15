"use client";

import { useEffect, useRef } from "react";
import { BUSY_STATUS_ID } from "@/lib/busyStatus";

function statusLine(): HTMLElement {
  const there = document.getElementById(BUSY_STATUS_ID);
  if (there) return there;
  const line = document.createElement("div");
  line.id = BUSY_STATUS_ID;
  line.className = "visually-hidden";
  line.setAttribute("role", "status");
  document.body.appendChild(line);
  return line;
}

/**
 * Inside a busy Button: writes the button's words ("Selling your Card") to the page's status line. A button's own
 * `aria-busy` is not read out, and a disabled button drops out of the reading order.
 */
export function BusySaid() {
  const mark = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const words = mark.current?.parentElement?.querySelector(".btn-busy")?.textContent?.trim();
    if (!words) return;
    const line = statusLine();
    line.textContent = words;
    return () => {
      if (line.textContent === words) line.textContent = "";
    };
  });
  return <span ref={mark} data-busy-said="" hidden />;
}
