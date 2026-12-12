export function mintPath(mint: string, pack?: string) {
  const query = new URLSearchParams({ token: mint });
  if (pack) query.set("pack", pack);
  return `/?${query}`;
}
