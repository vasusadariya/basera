import type { NextConfig } from "next";

// Static export: Amplify Hosting serves the `out/` folder. The API lives on API Gateway.
const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
};

export default nextConfig;
