import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@card-margin/sdk", "@card-margin/service"],
  devIndicators: false,
  // Only whether an upstream is set reaches the browser, never the upstream URL.
  env: { NEXT_PUBLIC_RPC_PROXY: process.env.RPC_UPSTREAM_URL ? "1" : "" },
  allowedDevOrigins: ["**.ts.net"],
};

export default config;
