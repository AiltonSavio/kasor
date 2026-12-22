"use client";

import { useLayoutEffect, useState } from "react";

const KEY = "kasor:open-shelves";

/** The long shelves opened whole in this tab: kept, so the way back from a Card finds it still drawn. */
export function useOpenShelves() {
  const [opened, setOpened] = useState<readonly string[]>([]);
  // Before the paint: YoursReturn looks for the Card she came back from on the next frame.
  useLayoutEffect(() => {
    try {
      const saved: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? "[]");
      if (Array.isArray(saved)) setOpened(saved.filter((id): id is string => typeof id === "string"));
    } catch {}
  }, []);
  function open(id: string) {
    const next = [...new Set([...opened, id])];
    setOpened(next);
    try {
      sessionStorage.setItem(KEY, JSON.stringify(next));
    } catch {}
  }
  return { isOpen: (id: string) => opened.includes(id), open };
}
