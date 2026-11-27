// Mounted only in the wrapper's private Next app. The demo player has SOL for fees,
// no tokens and no Cards. Signing and submission belong to the funded devnet E2E.
export async function POST(request: Request) {
  const { id, method } = await request.json();
  const context = { slot: 1 };
  const results: Record<string, unknown> = {
    getBalance: { context, value: 20_000_000 },
    getAccountInfo: { context, value: null },
    getProgramAccounts: [],
    getTokenAccountsByOwner: { context, value: [] },
  };
  if (Object.hasOwn(results, method)) return Response.json({ jsonrpc: "2.0", id, result: results[method] });
  return Response.json({
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Unsupported fixture method: ${method}` },
  });
}
