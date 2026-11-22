import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@card-margin/sdk"],
  devIndicators: false,
  allowedDevOrigins: ["*.ts.net"],
};

export default config;
