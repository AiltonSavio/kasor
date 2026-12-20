export function starterIsFor(starterAddress: string | undefined, walletAddress: string | undefined): boolean {
  return starterAddress !== undefined && starterAddress === walletAddress;
}
