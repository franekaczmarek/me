import type { NextConfig } from "next";
import { LEGACY_REDIRECTS } from "./lib/apps";

const nextConfig: NextConfig = {
  // Module URLs from before the apps (e.g. /todo) still work.
  async redirects() {
    return LEGACY_REDIRECTS.map((r) => ({ ...r, permanent: false }));
  },
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    // Auth is checked in the browser (AuthGate), so the server only renders a
    // loading state for gated pages and automatic instant-navigation validation
    // can't inspect them. Validate only segments that export `instant` explicitly.
    instantInsights: {
      validationLevel: "manual-warning",
    },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
