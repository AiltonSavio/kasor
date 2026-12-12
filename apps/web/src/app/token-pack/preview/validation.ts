export function plain(value: string) {
  return /[<>\p{Cc}\p{Cf}]/u.test(value) ? "" : value.trim();
}

export function socialLink(value: string) {
  try {
    const url = new URL(plain(value));
    if (url.protocol === "https:" && !url.username && !url.password) return url;
  } catch {}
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
