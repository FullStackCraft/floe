import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "export",
  turbopack: { root: path.resolve(__dirname, "..") },
  basePath: process.env.NODE_ENV === "production" ? "/floe" : "",
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
