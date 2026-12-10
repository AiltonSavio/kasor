"use client";

import { DevGuide } from "../../DevGuide";

export default function Page({ params }: { params: Promise<{ step: string }> }) {
  return <DevGuide story="rip-again" params={params} />;
}
