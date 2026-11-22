/** The Player's own Card, shown as Collector Crypt serves it, with nothing drawn around it. */
export function CardImage({ url, name, dim }: { url?: string; name: string; dim?: boolean }) {
  if (!url) return <div className="slab-empty" />;
  // biome-ignore lint/performance/noImgElement: the Player's own Card from Collector Crypt
  return <img className={dim ? "slab dim" : "slab"} src={url} alt={name} />;
}
