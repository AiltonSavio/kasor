/** The edges, in px from the top of the screen, that say whether a guide step's content is centred. */
export type GuideEdges = { barBottom: number; nextTop: number; blockTop: number; blockBottom: number };

/**
 * How far the middle of a step's content block (figure, title, line) sits below the middle of the space between the progress
 * bar and Next; negative when above. Ticket 50 holds it within 24 px.
 */
export function centreOffset({ barBottom, nextTop, blockTop, blockBottom }: GuideEdges): number {
  return (blockTop + blockBottom) / 2 - (barBottom + nextTop) / 2;
}

/** Reads the edges off an open guide (the dev page and scripts/check-guide.mjs measure with it). */
export function guideEdges(root: ParentNode): GuideEdges | undefined {
  const bar = root.querySelector(".story-bars")?.getBoundingClientRect();
  const next = root.querySelector(".story-next")?.getBoundingClientRect();
  const block = root.querySelector(".story-block")?.getBoundingClientRect();
  if (!bar || !next || !block) return undefined;
  return { barBottom: bar.bottom, nextTop: next.top, blockTop: block.top, blockBottom: block.bottom };
}
