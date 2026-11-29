import { App } from "@/components/App";
import { cachedPacks, currentPacks } from "@/server/packs";

export const dynamic = "force-dynamic";

/**
 * The first screen is drawn on the server with the first pack's name already in it, from the catalogue the server keeps, so
 * the title never swaps from a skeleton. A cold server has nothing yet: the page shows the skeleton as before while the
 * catalogue is read for the next visit.
 */
export default function Page() {
  const initialPacks = cachedPacks();
  if (!initialPacks) void currentPacks().catch(() => undefined);
  return <App initialPacks={initialPacks} />;
}
