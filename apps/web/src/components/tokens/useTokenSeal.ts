import { useEffect, useState } from "react";
import { imageAt } from "@/app/token-pack/preview/theme";

// A plain disc on the Pack: the scalloped edge is Kasor's own mark, not a token's.
const DISC = "M32 1A31 31 0 1 1 32 63A31 31 0 1 1 32 1Z";
const NEUTRAL = `${DISC}M32 12L48 32 32 52 16 32Z`;

// Cut the icon out of the Pack's own ink. The same even-odd path prints on SVG and the opening texture.
function cutout(image: HTMLImageElement) {
  const canvas = document.createElement("canvas");
  const size = 44;
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return NEUTRAL;
  const side = Math.min(image.width, image.height);
  ctx.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, size, size);
  const pixels = ctx.getImageData(0, 0, size, size).data;
  const light = [];
  for (let i = 0; i < pixels.length; i += 4) {
    light.push(
      pixels[i + 3] < 128
        ? -1
        : Math.round(0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2]),
    );
  }
  const visible = light.filter((v) => v >= 0);
  if (visible.length < 20) return NEUTRAL;
  const mean = visible.reduce((a, b) => a + b, 0) / visible.length;
  const silhouette = Math.max(...visible) - Math.min(...visible) < 24;
  if (silhouette && visible.length === light.length) return NEUTRAL;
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
      path += `M${10 + left} ${10 + y}H${10 + x}v1H${10 + left}Z`;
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
