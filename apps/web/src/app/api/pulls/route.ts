import { readPulls } from "@/server/social/read";
import { socialStore } from "@/server/social/runtime";

export function GET(request: Request) {
  return readPulls(request, socialStore());
}
