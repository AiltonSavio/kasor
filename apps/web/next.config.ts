import type { NextConfig } from "next";
import { missingRpc } from "./src/lib/rpcSetting";

const noRpc = missingRpc(process.env);
if (noRpc) throw new Error(noRpc);

const config: NextConfig = {
  transpilePackages: ["@kasor/sdk", "@kasor/service"],
  devIndicators: false,
  env: { NEXT_PUBLIC_RPC_PROXY: process.env.RPC_UPSTREAM_URL ? "1" : "" },
  allowedDevOrigins: ["**.ts.net"],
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
