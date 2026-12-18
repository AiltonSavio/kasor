import { notFound } from "next/navigation";

const WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";

/**
 * The link preview's picture, and its fallback, for one token and Pack: each at its full 1200 by 630 and at the
 * 320 by 168 where a chat app shows it smallest. The pictures are the real route's, so this also shows what the
 * Worker would send. `?mint=<mint>&pack=<code>`.
 */
export default async function SharePictureDev({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  if (process.env.NODE_ENV === "production") notFound();
  const { mint = WIF, pack } = await searchParams;
  const query = pack ? `&pack=${encodeURIComponent(pack)}` : "";
  const shown = [
    { name: "picture", src: `/tokens/${encodeURIComponent(mint)}/share-image?v=0${query}` },
    { name: "fallback", src: `/dev/share-picture/fallback?mint=${encodeURIComponent(mint)}${query}` },
  ];
  return (
    <main
      data-share-picture
      style={{ padding: 24, display: "grid", gap: 32, background: "#1b1f24", color: "#e8f1fa" }}
    >
      {shown.map(({ name, src }) => (
        <section key={name} style={{ display: "grid", gap: 12 }}>
          <h2 style={{ margin: 0 }}>{name}</h2>
          <div style={{ display: "flex", gap: 24, alignItems: "flex-start" }}>
            {/* biome-ignore lint/performance/noImgElement: the route's own picture, shown at two fixed sizes */}
            <img src={src} width={1200} height={630} alt={`${name} at full size`} />
            {/* biome-ignore lint/performance/noImgElement: the route's own picture, shown at two fixed sizes */}
            <img src={src} width={320} height={168} alt={`${name} at 320 by 168`} />
          </div>
        </section>
      ))}
    </main>
  );
}
