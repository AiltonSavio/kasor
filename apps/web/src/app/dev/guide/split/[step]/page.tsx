// DEV ONLY: the Pack Split story of How it works on one step (DevGuide).
"use client";

import { DevGuide } from "../../DevGuide";

export default function Page({ params }: { params: Promise<{ step: string }> }) {
  return <DevGuide story="split" params={params} />;
}
