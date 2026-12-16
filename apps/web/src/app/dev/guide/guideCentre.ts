export type GuideEdges = { barBottom: number; nextTop: number; blockTop: number; blockBottom: number };

export function centreOffset({ barBottom, nextTop, blockTop, blockBottom }: GuideEdges): number {
  return (blockTop + blockBottom) / 2 - (barBottom + nextTop) / 2;
}

export function guideEdges(root: ParentNode): GuideEdges | undefined {
  const bar = root.querySelector(".story-bars")?.getBoundingClientRect();
  const next = root.querySelector(".story-next")?.getBoundingClientRect();
  const block = root.querySelector(".story-block")?.getBoundingClientRect();
  if (!bar || !next || !block) return undefined;
  return { barBottom: bar.bottom, nextTop: next.top, blockTop: block.top, blockBottom: block.bottom };
}
