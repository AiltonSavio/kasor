export function ink(color: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(color.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? "#000000" : "#ffffff";
}

export function imageAt(src: string) {
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.src = src;
  return image.decode().then(() => image);
}

export function logoColor(image: HTMLImageElement) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 16;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.drawImage(image, 0, 0, 16, 16);
  const pixels = ctx.getImageData(0, 0, 16, 16).data;
  let best = -1,
    color: string | undefined;
  for (let i = 0; i < pixels.length; i += 4) {
    const rgb = Array.from(pixels.slice(i, i + 3));
    const saturation = Math.max(...rgb) - Math.min(...rgb);
    if (pixels[i + 3] > 200 && saturation > best) {
      best = saturation;
      color = `#${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
    }
  }
  return color;
}

// Draw inside the oval. PackFace and Rip3D still print the seal, franchise and price.
export type PouchDesign = { color: string; title: string; mark?: string; wrapper: string };
export async function decorate(base: string, { color: accent, title, mark: logo, wrapper }: PouchDesign) {
  const [foil, mark, scene] = await Promise.all([
    imageAt(base).catch(() => undefined),
    logo ? imageAt(logo).catch(() => undefined) : undefined,
    wrapper ? imageAt(wrapper) : undefined,
  ]);
  const canvas = document.createElement("canvas");
  canvas.width = 600;
  canvas.height = 1000;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error();
  if (foil) ctx.drawImage(foil, 0, 0, 600, 1000);
  else {
    ctx.fillStyle = "#26364d";
    ctx.fillRect(0, 0, 600, 1000);
  }
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(300, 505, 184, 225, 0, 0, 2 * Math.PI);
  ctx.clip();
  ctx.fillStyle = accent;
  ctx.globalAlpha = scene ? 1 : 0.42;
  ctx.fillRect(0, 260, 600, 500);
  ctx.globalAlpha = 1;
  if (scene) {
    const scale = Math.max(368 / scene.width, 450 / scene.height);
    const w = scene.width * scale,
      h = scene.height * scale;
    ctx.drawImage(scene, 300 - w / 2, 505 - h / 2, w, h);
  }
  ctx.restore();
  ctx.strokeStyle = accent;
  ctx.lineWidth = 7;
  ctx.stroke();
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(300, 470, 88, 0, 2 * Math.PI);
  ctx.fill();
  ctx.textAlign = "center";
  if (mark) {
    ctx.save();
    ctx.clip();
    const side = Math.min(mark.width, mark.height);
    ctx.drawImage(mark, (mark.width - side) / 2, (mark.height - side) / 2, side, side, 212, 382, 176, 176);
    ctx.restore();
  } else {
    ctx.fillStyle = ink(accent);
    ctx.font = "bold 96px serif";
    ctx.fillText(Array.from(title)[0], 300, 502);
  }
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.roundRect(110, 588, 380, 74, 18);
  ctx.fill();
  ctx.fillStyle = ink(accent);
  ctx.font = "bold 36px sans-serif";
  ctx.fillText(title, 300, 638, 350);
  return canvas.toDataURL("image/webp", 0.94);
}
