// Telegram's and Discord's calls. The Worker checks each against the platform's secret or signature before passing it
// here (`worker/hooks.ts`), and refuses everything else at this address.
import { platformCalled } from "@/server/channels/incoming";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ platform: string }> }) {
  return platformCalled((await params).platform, request);
}
