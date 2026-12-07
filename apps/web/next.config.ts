import type { NextConfig } from "next";
import { missingRpc } from "./src/lib/rpcSetting";

const noRpc = missingRpc(process.env);
if (noRpc) throw new Error(noRpc);

// Names this build to the copy of a visit saved on the device (src/lib/data/savedVisit.ts): another build's is discarded.
const build = process.env.KASOR_BUILD ?? new Date().toISOString();

const config: NextConfig = {
  transpilePackages: ["@kasor/sdk", "@kasor/service"],
  devIndicators: false,
  env: { NEXT_PUBLIC_RPC_PROXY: process.env.RPC_UPSTREAM_URL ? "1" : "", NEXT_PUBLIC_APP_BUILD: build },
  allowedDevOrigins: ["**.ts.net"],
  // A screen visited in the last minute is drawn again from what the router kept, with no wait for the server: its data
  // comes from the client data cache (src/lib/data), which refreshes it behind the screen.
  experimental: { staleTimes: { dynamic: 60 } },
  async headers() {
    const fresh = [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }];
    return [
      {
        source: "/sw.js",
        headers: [...fresh, { key: "Content-Type", value: "application/javascript; charset=utf-8" }],
      },
      { source: "/offline.html", headers: fresh },
    ];
  },
};

export default config;
