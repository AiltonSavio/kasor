import { useEffect, useState } from "react";
import { imageAt } from "@/app/token-pack/preview/theme";

import { SEAL_DISC as DISC } from "@/lib/seal";

const NEUTRAL = `${DISC}M32 12L48 32 32 52 16 32Z`;

// Cut the icon out of the Pack's own ink, as a round mark filling the disc: a square logo's corners are left off.
// The same even-odd path prints on SVG and the opening texture.
function cutout(image: HTMLImageElement) {
  const canvas = document.createElement("canvas");
  const size = 58;
  const edge = (64 - size) / 2;
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return NEUTRAL;
  const side = Math.min(image.width, image.height);
  ctx.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, size, size);
  const pixels = ctx.getImageData(0, 0, size, size).data;
  const light = [];
  let round = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const x = (i / 4) % size;
    const y = Math.floor(i / 4 / size);
    const inside = (x + 0.5 - size / 2) ** 2 + (y + 0.5 - size / 2) ** 2 <= (size / 2) ** 2;
    if (inside) round += 1;
    light.push(
      !inside || pixels[i + 3] < 128
        ? -1
        : Math.round(0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2]),
    );
  }
  const visible = light.filter((v) => v >= 0);
  if (visible.length < 20) return NEUTRAL;
  const mean = visible.reduce((a, b) => a + b, 0) / visible.length;
  const silhouette = Math.max(...visible) - Math.min(...visible) < 24;
  if (silhouette && visible.length === round) return NEUTRAL;
  const mask = light.map((v) => v >= 0 && (silhouette || v > mean));
  let path = DISC;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; ) {
      if (!mask[y * size + x]) {
        x++;
        continue;
      }
      const left = x;
      while (x < size && mask[y * size + x]) x++;
      path += `M${edge + left} ${edge + y}H${edge + x}v1H${edge + left}Z`;
    }
  }
  return path;
}

// Trending may already have cached the plain image without permission to read pixels.
function sealSource(image: string) {
  if (!image.startsWith("https://")) return image;
  const url = new URL(image);
  url.search += (url.search ? "&" : "?") + "kasor-seal=1";
  return url.href;
}

export function useTokenSeal(image?: string) {
  const [ready, setReady] = useState<{ image: string; path: string }>();
  useEffect(() => {
    let current = true;
    if (image)
      void imageAt(sealSource(image))
        .then(cutout)
        .then((path) => {
          if (current) setReady({ image, path });
        })
        .catch(() => {
          if (current) setReady({ image, path: NEUTRAL });
        });
    return () => {
      current = false;
    };
  }, [image]);
  const path = ready && ready.image === image ? ready.path : NEUTRAL;
  return { path, image: path === NEUTRAL ? image : undefined };
}
