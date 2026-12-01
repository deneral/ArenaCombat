import type { NextConfig } from "next";

/**
 * Static export for GitHub Pages.
 * The workflow sets NEXT_PUBLIC_BASE_PATH=/<repo-name> (project pages).
 * Leave it unset for a user/org site (<user>.github.io) or local builds.
 */
const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";

const nextConfig: NextConfig = {
  output: "export",
  basePath,
  assetPrefix: basePath || undefined,
  trailingSlash: true,
  images: { unoptimized: true },
  reactStrictMode: false,
};

export default nextConfig;
