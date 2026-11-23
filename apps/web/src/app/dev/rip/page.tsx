// DEV ONLY: the pack's tear on its own, with a real pack and no wallet, for motion checks.
"use client";

import { notFound } from "next/navigation";
import { useEffect, useState } from "react";
import { Tear } from "@/components/Tear";
import { accentFor, type Pack } from "@/lib/packs";

const pack = { code: "onepiece_50", name: "One Piece Pack", price: 50 } as unknown as Pack;

export default function Page() {
  if (process.env.NODE_ENV === "production") notFound();
  const [run, setRun] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => setRun((n) => n + 1), 4000);
    return () => clearTimeout(t);
  }, []);
  return (
    <main className="screen">
      <Tear key={run} pack={pack} accent={accentFor(50)} />
    </main>
  );
}
