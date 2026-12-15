export function plain(value: string) {
  return /[<>\p{Cc}\p{Cf}]/u.test(value) ? "" : value.trim();
}

export function socialLink(value: string) {
  try {
    const url = new URL(plain(value));
    if (url.protocol === "https:" && !url.username && !url.password) return url;
  } catch {}
}

export const deviceSizes = { Phone: [390, 844], Laptop: [1440, 900] } as const;
export function linkFields(social: string) {
  const fields = ["", "", ""];
  for (const value of social.split(/\s+/).filter(Boolean)) {
    const host = socialLink(value)?.hostname.replace(/^www\./, "");
    const i = host === "t.me" ? 2 : host === "x.com" || host === "twitter.com" ? 1 : 0;
    fields[fields[i] ? fields.indexOf("") : i] = value;
  }
  return fields;
}
export function editorLinks(fields: string[]) {
  const links = fields
    .map((s, i) => {
      const v = s.trim();
      if (!v || /^[a-z]+:/i.test(v)) return v;
      if (i && /^@?[\w]+$/.test(v))
        return (i === 1 ? "https://x.com/" : "https://t.me/") + v.replace(/^@/, "");
      return `https://${v}`;
    })
    .filter(Boolean);
  const social = links.join(" ");
  return social.length <= 600 && links.every((l) => !/\s/.test(l) && socialLink(l)) ? social : undefined;
}
