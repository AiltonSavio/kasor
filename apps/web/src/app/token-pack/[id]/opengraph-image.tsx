import { ImageResponse } from "next/og";
import { publishedPage } from "@/server/tokenPack/published";
import { ink } from "../preview/theme";

export const dynamic = "force-dynamic";
export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const page = await publishedPage((await params).id, true);
  if (!page) return new Response(null, { status: 404 });
  const { ground, color, title, mint } = page.draft;
  const image = page.socialArt;
  return new ImageResponse(
    <div
      style={{
        display: "flex",
        width: "100%",
        height: "100%",
        padding: 72,
        background: ground,
        color: ink(ground),
        alignItems: "center",
        gap: 56,
      }}
    >
      <div
        style={{
          display: "flex",
          width: 280,
          height: 440,
          backgroundColor: color,
          ...(image ? { backgroundImage: `url(${image})` } : {}),
          color: ink(color),
          borderRadius: 18,
          alignItems: "center",
          justifyContent: "center",
          fontSize: 176,
        }}
      >
        {image ? null : "K"}
      </div>
      <div style={{ display: "flex", flexDirection: "column", width: 710, gap: 24 }}>
        <div style={{ fontSize: 32 }}>Kasor · Unofficial community Pack</div>
        <div style={{ fontSize: 74, wordBreak: "break-word" }}>{title}</div>
        <div style={{ fontSize: 24 }}>{mint}</div>
      </div>
    </div>,
    { width: 1200, height: 630, headers: { "cache-control": "no-store" } },
  );
}
