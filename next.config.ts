import type { NextConfig } from "next";
import path from "path";

const nextConfig: NextConfig = {
  // Self-contained production server output (server.js + traced node_modules)
  // for container deployment. Does not affect `next dev` or `next start`.
  output: "standalone",
  outputFileTracingRoot: path.join(__dirname),
  experimental: {
    webpackBuildWorker: false,
  },
};

export default nextConfig;