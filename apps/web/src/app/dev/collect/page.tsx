"use client";
// DEV ONLY: the Collect state of the start screen with a made-up $20.70 Claim balance, for design checks.
import { notFound } from "next/navigation";
import { Collect } from "@/components/Collect";
import { Home } from "@/components/Home";

export default function Page() {
  if (process.env.NODE_ENV === "production") notFound();
  return (
    <Home
      bar={<span className="pill">2dAL…7zow</span>}
      actions={
        <button type="button" className="btn primary">
          Rip a pack
        </button>
      }
      yours={<Collect amount={20_700_000n} busy={false} onCollect={() => {}} />}
    />
  );
}
