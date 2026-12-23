import { useQuery } from "@tanstack/react-query";
import { mintIdentityRead } from "@/lib/data/tokenPacks";
import { MintLogo } from "./tokens/MintHeader";

/** The logo of the token a taken Answer's Player plays for. */
export function SeatToken({ mint }: { mint: string }) {
  const { image, symbol } = useQuery(mintIdentityRead(mint)).data ?? {};
  return (
    <span className="split-ticket-token" role="img" aria-label={`Playing for ${symbol ?? "a token"}`}>
      <MintLogo key={image} image={image} size={26} />
    </span>
  );
}
