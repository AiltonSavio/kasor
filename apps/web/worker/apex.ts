// `kasor.app` and `www.kasor.app` until mainnet is live: every request goes to the devnet sandbox by a 302, which no
// browser keeps, so the mainnet Worker can take both hosts back. Deployed alone (`wrangler.apex.jsonc`); delete this
// Worker when the hosts move to `kasor`.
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
