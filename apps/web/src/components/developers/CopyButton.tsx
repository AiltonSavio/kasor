"use client";

import { useState } from "react";
import { Button } from "../Button";

/** Copies a text, and says so on the button for a moment. */
export function CopyButton({
  text,
  label,
  variant = "secondary",
}: {
  text: string;
  label: string;
  variant?: "primary" | "secondary";
}) {
  const [said, setSaid] = useState<string>();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setSaid("Copied");
    } catch {
      setSaid("Copy failed");
    }
    setTimeout(() => setSaid(undefined), 2000);
  };
  return (
    <Button variant={variant} size="chip" onClick={() => void copy()} aria-live="polite">
      {said ?? label}
    </Button>
  );
}
