import { isAddress } from "@solana/kit";
import { plain, socialLink } from "@/app/token-pack/preview/validation";
import { type Draft, layouts } from "@/lib/tokenPack/community";

async function image(data: string) {
  if (data === "") return "";
  if (typeof data !== "string" || data.length > 560000 || !data.startsWith("data:image/webp;base64,"))
    throw new Error();
  const bytes = Buffer.from(data.slice(23), "base64");
  if (bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 8, 12) !== "WEBP")
    throw new Error();
  const sharp = (await import("sharp")).default;
  const source = sharp(bytes, { limitInputPixels: 1200 * 1200 });
  const meta = await source.metadata();
  if (meta.format !== "webp" || meta.width > 1200 || meta.height > 1200 || (meta.pages ?? 1) > 1)
    throw new Error();
  const encoded = await source.webp({ quality: 88 }).toBuffer();
  if (encoded.length > 400000) throw new Error();
  return `data:image/webp;base64,${encoded.toString("base64")}`;
}

export async function validateDraft(input: Draft): Promise<Draft | undefined> {
  try {
    const { layout, mint, title, intro, social, color, ground, finish, packs, prefer } = input;
    if (
      (input.arranged !== undefined && input.arranged !== true) ||
      (layout !== undefined && !layouts.includes(layout)) ||
      !isAddress(mint) ||
      (title !== "" && !plain(title)) ||
      title.length > 42 ||
      intro.length > 160 ||
      typeof intro !== "string" ||
      (intro && !plain(intro)) ||
      typeof social !== "string" ||
      social.length > 600 ||
      ![color, ground].every((c) => typeof c === "string" && /^#[\da-f]{6}$/i.test(c)) ||
      !["Foil", "Poster", "Classic"].includes(finish) ||
      !Array.isArray(packs) ||
      packs.length > 100 ||
      packs.some((code) => typeof code !== "string" || !/^[-\w]{1,80}$/.test(code)) ||
      typeof prefer !== "string" ||
      (prefer && prefer !== mint) ||
      /[✓✔☑✅]|\b(verified|official|kasor)\b/i.test(`${title} ${intro}`.normalize("NFKC"))
    )
      return;
    const actions = input.actions;
    if (
      actions !== undefined &&
      (!actions ||
        typeof actions.split !== "boolean" ||
        typeof actions.borrow !== "boolean" ||
        typeof actions.ripAgain !== "boolean")
    )
      return;
    const links = social.trim() ? social.trim().split(/\s+/) : [];
    if (links.length > 3 || links.some((u) => !socialLink(u))) return;
    const [logo, background, wrapper] = await Promise.all([
      image(input.logo),
      image(input.background),
      image(input.wrapper),
    ]);
    return {
      ...(actions && {
        actions: { split: actions.split, borrow: actions.borrow, ripAgain: actions.ripAgain },
      }),
      ...(input.arranged === true && { arranged: true }),
      layout,
      mint,
      title: plain(title),
      intro: plain(intro),
      social: links.join(" "),
      color,
      ground,
      finish,
      packs: [...new Set(packs)],
      prefer,
      logo,
      background,
      wrapper,
    };
  } catch {
    return;
  }
}

/** Decode the uploaded WebP on the Node origin. The social renderer accepts PNG. */
export async function socialArt(draft: Draft) {
  const { color } = draft;
  const art = draft.wrapper || draft.logo || draft.background;
  if (art) {
    const sharp = (await import("sharp")).default;
    const png = await sharp(Buffer.from(art.slice(art.indexOf(",") + 1), "base64"))
      .resize(280, 440, { fit: draft.logo === art ? "contain" : "cover", background: color })
      .png()
      .toBuffer();
    return `data:image/png;base64,${png.toString("base64")}`;
  }
}
