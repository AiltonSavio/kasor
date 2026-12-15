"use client";
import { useEffect, useRef } from "react";
import { linkFields, socialLink } from "@/app/token-pack/preview/validation";
import { countVisit } from "@/lib/data/community";
import type { Source } from "@/lib/tokenPack/community";
import "./community.css";
export function PageVisit({ id, source }: { id: string; source: Source }) {
  const seen = useRef("");
  useEffect(() => {
    if (seen.current === id) return;
    seen.current = id;
    void countVisit(id, source).catch(() => undefined);
  }, [id, source]);
  return null;
}
const icons = [
  <g key="site" fill="none" stroke="currentColor" strokeWidth="1.7">
    <circle cx="12" cy="12" r="10" />
    <ellipse cx="12" cy="12" rx="4" ry="10" />
    <path d="M2 12h20" />
  </g>,
  <path key="x" d="M2 2h6l5 7 6-7h3l-8 9 8 11h-6l-6-8-7 8H1l8-10zM6 4l11 16h1L7 4z" fillRule="evenodd" />,
  <path
    key="telegram"
    d="M2 11 21 3q2-1 1 2l-3 15q-.3 2-2 1l-7-5q-1-.7 0-1.6L18 7 7 13.6 2 12.4q-2-.7 0-1.4"
  />,
];
export function TokenLinks({ social }: { social: string }) {
  return (
    <span className="token-links">
      {linkFields(social).map(
        (url, i) =>
          socialLink(url) && (
            <a
              key={url}
              href={url}
              aria-label={["Site", "X", "Telegram"][i]}
              title={["Site", "X", "Telegram"][i]}
              target="_blank"
              rel="noreferrer nofollow ugc"
            >
              <span className="visually-hidden">{["Site", "X", "Telegram"][i]}</span>
              <svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor" aria-hidden="true">
                {icons[i]}
              </svg>
            </a>
          ),
      )}
    </span>
  );
}
