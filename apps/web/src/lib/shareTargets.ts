/** Where a share button posts (ticket 43). The image cannot travel in these links: it is copied first, to paste in. */
export type ShareTarget = "x" | "telegram" | "whatsapp";

export type SharePost = { text: string; url: string };

/** The address that opens a platform's composer with the post's words and the app's link. */
export function shareIntent(target: ShareTarget, post: SharePost): string {
  if (target === "x")
    return `https://x.com/intent/post?${new URLSearchParams({ text: post.text, url: post.url })}`;
  if (target === "telegram")
    return `https://t.me/share/url?${new URLSearchParams({ url: post.url, text: post.text })}`;
  return `https://wa.me/?${new URLSearchParams({ text: `${post.text} ${post.url}` })}`;
}
