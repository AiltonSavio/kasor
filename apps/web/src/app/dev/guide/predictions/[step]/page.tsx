// DEV ONLY: the Predictions story of How it works on one step (DevGuide).
"use client";

import { DevGuide } from "../../DevGuide";

export default function Page({ params }: { params: Promise<{ step: string }> }) {
  return <DevGuide story="predictions" params={params} />;
}
