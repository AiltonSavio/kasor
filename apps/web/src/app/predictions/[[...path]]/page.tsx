import { redirect } from "next/navigation";
import { HOME } from "@/lib/routes";

export default function Predictions(_props: { params: Promise<{ path?: string[] }> }) {
  redirect(HOME);
}
