import { notFound } from "next/navigation";
import { LAYOUTS } from "@/lib/sharePicture";

const WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const SHOWN = [...LAYOUTS, "fallback"] as const;

/**
 * Every way the link preview's picture is drawn, for one token and Pack, side by side: at its full 1200 by 630 and at
 * the 320 by 168 where a chat app shows it smallest. The pictures are the real route's, so this also shows what the
 * Worker would send. `?mint=<mint>&pack=<code>`.
 */
export default async function SharePictureDev({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  if (process.env.NODE_ENV === "production") notFound();
  const { mint = WIF, pack } = await searchParams;
  const src = (layout: string) =>
    `/tokens/${encodeURIComponent(mint)}/share-image?layout=${layout}${pack ? `&pack=${encodeURIComponent(pack)}` : ""}`;
  return (
    <main
      data-share-picture
      style={{ padding: 24, display: "grid", gap: 32, background: "#1b1f24", color: "#e8f1fa" }}
    >
      {SHOWN.map((layout) => (
        <section key={layout} style={{ display: "grid", gap: 12 }}>
          <h2 style={{ margin: 0 }}>{layout}</h2>
          <div style={{ display: "flex", gap: 24, alignItems: "flex-start" }}>
            {/* biome-ignore lint/performance/noImgElement: the route's own picture, shown at two fixed sizes */}
            <img src={src(layout)} width={1200} height={630} alt={`${layout} at full size`} />
            {/* biome-ignore lint/performance/noImgElement: the route's own picture, shown at two fixed sizes */}
            <img src={src(layout)} width={320} height={168} alt={`${layout} at 320 by 168`} />
          </div>
        </section>
      ))}
    </main>
  );
}
