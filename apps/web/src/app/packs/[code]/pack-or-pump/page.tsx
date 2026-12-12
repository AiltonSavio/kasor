import { redirect } from "next/navigation";
import { HOME } from "@/lib/routes";

export default function Page() {
  redirect(HOME);
}
