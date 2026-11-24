import { join } from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Docker: servidor enxuto em .next/standalone (web/Dockerfile).
  output: "standalone",
  // Monorepo pnpm: rastreia dependências a partir da raiz.
  outputFileTracingRoot: join(import.meta.dirname, ".."),
  cacheComponents: true,
  partialPrefetching: true,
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
