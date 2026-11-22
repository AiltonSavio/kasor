import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@card-margin/sdk"],
  allowedDevOrigins: ["*.ts.net"],
};

export default config;
