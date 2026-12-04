// `kasor.app` and `www.kasor.app` until mainnet is live (apps/web/README.md, "Hosting on Cloudflare").
export const SANDBOX = "https://devnet.kasor.app";

export default {
  async fetch(request: Request): Promise<Response> {
    const { pathname, search } = new URL(request.url);
    return new Response(null, {
      status: 302,
      headers: { location: `${SANDBOX}${pathname}${search}`, "cache-control": "no-store" },
    });
  },
};
