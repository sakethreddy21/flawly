import { join } from "node:path";
import type { NextConfig } from "next";

const config: NextConfig = {
  // Only the small parts that run in the page are bundled. The server loads the rest itself, see src/server/get.ts.
  transpilePackages: ["@flawly/core"],
  turbopack: { root: join(import.meta.dirname, "../..") },
  devIndicators: false,
  poweredByHeader: false,
  // `npm run typecheck` checks the types.
  typescript: { ignoreBuildErrors: true },
};
export default config;
