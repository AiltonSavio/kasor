export type ShareTarget = "x" | "telegram" | "whatsapp";

export type SharePost = { text: string; url: string };

export function shareIntent(target: ShareTarget, post: SharePost): string {
  if (target === "x")
    return `https://x.com/intent/post?${new URLSearchParams({ text: post.text, url: post.url })}`;
  if (target === "telegram")
    return `https://t.me/share/url?${new URLSearchParams({ url: post.url, text: post.text })}`;
  return `https://wa.me/?${new URLSearchParams({ text: `${post.text} ${post.url}` })}`;
}
