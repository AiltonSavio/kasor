export function plain(value: string) {
  return /[<>\p{Cc}\p{Cf}]/u.test(value) ? "" : value.trim();
}

export function socialLink(value: string) {
  try {
    const url = new URL(plain(value));
    if (url.protocol === "https:" && !url.username && !url.password) return url;
  } catch {}
}

export function ink(color: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(color.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? "#000000" : "#ffffff";
}

export async function artwork(file: File) {
  if (file.size > 2 * 1024 * 1024) throw new Error();
  const bytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const png = [137, 80, 78, 71, 13, 10, 26, 10];
  if (
    !(file.type === "image/png" && png.every((v, i) => v === bytes[i])) &&
    !(file.type === "image/jpeg" && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255)
  )
    throw new Error();
  const bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width > 4096 || bitmap.height > 4096) throw new Error();
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/webp", 0.9);
  } finally {
    bitmap.close();
  }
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
export async function decorate(base: string, accent: string, title: string, logo?: string, wrapper?: string) {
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
