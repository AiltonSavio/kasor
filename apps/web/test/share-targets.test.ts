// Ticket 43: the share buttons open X, Telegram or WhatsApp with the post's words and the app's address.
import { describe, expect, it } from "vitest";
import { shareIntent } from "@/lib/shareTargets";

const post = { text: "Kept the slab + $1.80 practice profit on Kasor", url: "https://kasor.app/" };

describe("a share button's address", () => {
  it("opens X's composer with the words and the link", () => {
    const u = new URL(shareIntent("x", post));
    expect(`${u.origin}${u.pathname}`).toBe("https://x.com/intent/post");
    expect(u.searchParams.get("text")).toBe(post.text);
    expect(u.searchParams.get("url")).toBe(post.url);
  });

  it("opens Telegram's share with the link and the words", () => {
    const u = new URL(shareIntent("telegram", post));
    expect(`${u.origin}${u.pathname}`).toBe("https://t.me/share/url");
    expect(u.searchParams.get("url")).toBe(post.url);
    expect(u.searchParams.get("text")).toBe(post.text);
  });

  it("opens WhatsApp with the words and the link in one message", () => {
    const u = new URL(shareIntent("whatsapp", post));
    expect(`${u.origin}${u.pathname}`).toBe("https://wa.me/");
    expect(u.searchParams.get("text")).toBe(`${post.text} ${post.url}`);
  });
});
