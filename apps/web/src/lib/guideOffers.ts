import { actionsOff, type CreatorActions } from "./tokenPack/community";

/** What the page on screen offers beside Rip, in a creator's own switches; with none said, it offers only Rip. */
export type GuideOffers = CreatorActions;
export const ONLY_RIP: GuideOffers = actionsOff;
