const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function termsAvailable(input: {
  network: "devnet" | "mainnet";
  operatorEmail: string;
  approved: boolean;
}): boolean {
  if (input.network !== "mainnet") return true;
  return EMAIL_SHAPE.test(input.operatorEmail.trim()) && input.approved;
}
