/** The purchase record's answer for a wallet that has bought nothing: nothing of its own holds a Rip back. */
export function noPurchases(url: string) {
  const query = new URL(url, "https://kasor.test").searchParams;
  return Response.json({ network: query.get("network"), wallet: query.get("wallet"), seq: 1, purchases: [] });
}
