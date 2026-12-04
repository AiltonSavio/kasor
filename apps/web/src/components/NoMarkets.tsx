export function NoMarkets() {
  return (
    <div className="cards-empty mk-empty">
      {/* biome-ignore lint/performance/noImgElement: static art, sized by its container */}
      <img className="mk-empty-art" src="/predictions/empty.webp" alt="" draggable={false} />
      <p className="empty-line" role="status">
        No markets are open right now.
      </p>
    </div>
  );
}
