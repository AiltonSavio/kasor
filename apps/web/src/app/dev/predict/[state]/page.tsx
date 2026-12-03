"use client";

import { notFound } from "next/navigation";
import { use, useEffect, useState } from "react";
import { predictWorld } from "../../../../../test/fixtures/loan-worlds";
import { FixtureLoan } from "../../FixtureLoan";

export default function Page({ params }: { params: Promise<{ state: string }> }) {
  const { state } = use(params);
  if (process.env.NODE_ENV === "production") notFound();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;
  const world = predictWorld(state, Date.now(), new URLSearchParams(window.location.search).has("sim"));
  if (!world) notFound();
  return <FixtureLoan world={world} />;
}
